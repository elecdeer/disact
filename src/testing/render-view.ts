import type {
  APIInteractionDataResolved,
  APIModalInteractionResponseCallbackData,
  APIUser,
} from "discord-api-types/v10";
import type { MessageFile, SerializedMessage } from "../core/components/message.ts";
import {
  createDisact,
  DEFAULT_DEFER_AFTER_MS,
  type DisactOptions,
  SUSPENSE_MARGIN_MS,
} from "../runtime/app.ts";
import { createBackgroundTasks } from "../runtime/background.ts";
import type { InteractionResponse, MessageData } from "../runtime/message-body.ts";
import { createMemoryStateStore } from "../runtime/store.ts";
import type { ViewDefinition } from "../runtime/view.ts";
import {
  createCommandInteraction,
  createComponentInteraction,
  createModalSubmitInteraction,
  type ModalInputValue,
  TEST_USER,
} from "./index.ts";
import { resolveMessageFiles } from "./attachments.ts";
import { createMockRest } from "./mock-rest.ts";
import {
  type ButtonInfo,
  collectContents,
  formatFiles,
  formatMessage,
  formatModal,
  matchesText,
  type SelectInfo,
  type TextMatcher,
} from "./queries.ts";

const FLAG_EPHEMERAL = 1 << 6;
const DEFAULT_FIND_TIMEOUT_MS = 1000;
const POLL_INTERVAL_MS = 10;

export interface RenderViewOptions extends Omit<DisactOptions, "views" | "rest"> {
  /** 一緒に登録する view（view の中から別の view を使う場合など） */
  readonly views?: DisactOptions["views"];
  /** 操作するユーザー。省略時は TEST_USER */
  readonly user?: APIUser;
  /** メッセージを作ったコマンドを実行したユーザー。省略時は user。null ならコマンドへの応答でないメッセージ */
  readonly invoker?: APIUser | null;
  readonly guildId?: string;
}

export interface FindOptions {
  /** 待つ最長の時間（ミリ秒）。省略時は 1000 */
  readonly timeout?: number;
}

/** 表示中のメッセージを調べる */
export interface Screen {
  /** 表示中のメッセージ */
  readonly message: SerializedMessage;
  /** 開いている modal。開いていなければ undefined */
  readonly modal: APIModalInteractionResponseCallbackData | undefined;
  /** 本人にだけ見えるメッセージ（エラーなど）の本文を、届いた順に返す */
  readonly ephemerals: () => string[];
  /** TextDisplay の本文を表示順に返す */
  readonly texts: () => string[];
  /** メッセージに添付されているファイルを返す */
  readonly files: () => MessageFile[];
  /** 照合に一致する TextDisplay の本文を返す。無ければ例外 */
  readonly getByText: (matcher: TextMatcher) => string;
  readonly queryByText: (matcher: TextMatcher) => string | undefined;
  /** 照合に一致する TextDisplay が表示されるまで待つ（Suspense の差し替えなど） */
  readonly findByText: (matcher: TextMatcher, options?: FindOptions) => Promise<string>;
  /** ラベルが照合に一致するボタンを返す。無ければ例外 */
  readonly getButton: (label: TextMatcher) => ButtonInfo;
  readonly queryButton: (label: TextMatcher) => ButtonInfo | undefined;
  readonly findButton: (label: TextMatcher, options?: FindOptions) => Promise<ButtonInfo>;
  /** placeholder が照合に一致する（省略時は最初の）セレクトメニューを返す。無ければ例外 */
  readonly getSelect: (placeholder?: TextMatcher) => SelectInfo;
  readonly querySelect: (placeholder?: TextMatcher) => SelectInfo | undefined;
  /** メッセージ（と開いている modal）の構造をテキストで返す */
  readonly debug: () => string;
}

/** ユーザーの操作をシミュレートする。応答が返った時点で戻り、その後の更新は findBy... で待つ */
export interface UserEvents {
  /** ボタンを押す */
  readonly click: (button: TextMatcher | ButtonInfo, options?: { as?: APIUser }) => Promise<void>;
  /** セレクトメニューで値を選ぶ。UserSelect などでは resolved に選んだユーザーなどの情報を渡す */
  readonly select: (
    select: TextMatcher | SelectInfo | undefined,
    values: readonly string[],
    options?: { as?: APIUser; resolved?: APIInteractionDataResolved },
  ) => Promise<void>;
  /** 開いている modal に値を入れて送信する */
  readonly submitModal: (
    values: Readonly<Record<string, ModalInputValue>>,
    options?: { as?: APIUser; resolved?: APIInteractionDataResolved },
  ) => Promise<void>;
  /** 開いている modal を閉じる（Discord には何も送られない） */
  readonly closeModal: () => void;
}

export interface RenderViewResult {
  readonly screen: Screen;
  readonly user: UserEvents;
  /** 応答の後も続いている処理（webhook での編集など）がすべて終わるまで待つ */
  readonly settle: () => Promise<void>;
}

/**
 * view を描画し、react-testing-library のように表示内容で部品を探して操作できるようにする。
 * Discord REST のモックを使うので、Suspense や flush による webhook での編集も画面に反映される。
 *
 * @example
 * const { screen, user } = await renderView(Counter, { label: "回数" });
 * await user.click("+1");
 * expect(screen.getByText("回数: 1")).toBeDefined();
 */
export const renderView = async <P extends object>(
  view: ViewDefinition<P>,
  props: P,
  options: RenderViewOptions = {},
): Promise<RenderViewResult> => {
  const {
    views = [],
    user: defaultUser,
    invoker: invokerOption,
    guildId,
    ...disactOptions
  } = options;
  const rest = createMockRest();
  const tasks = createBackgroundTasks(disactOptions.onError);
  const app = createDisact({
    store: createMemoryStateStore(),
    ...disactOptions,
    views: [view, ...views.filter((other) => other.name !== view.name)],
    // 429 の再試行で実際に待たないようにする
    rest: { fetch: rest.fetch, sleep: async () => {} },
  });
  const invoker = invokerOption === null ? undefined : (invokerOption ?? defaultUser ?? TEST_USER);

  let message: SerializedMessage = { flags: 0, components: [], allowed_mentions: { parse: [] } };
  let modal: APIModalInteractionResponseCallbackData | undefined;
  const ephemerals: string[] = [];
  let tokenCount = 0;

  /**
   * 表示中のメッセージを、編集や更新の内容で置き換える。
   */
  const applyEdit = (data: MessageData): void => {
    // Discord と同じく、添付ファイルを送らない編集では以前の添付が残り、reuse で指定した添付も残る
    const files = resolveMessageFiles(data, message.files);
    message = {
      flags: data.flags ?? message.flags,
      components: data.components ?? message.components,
      allowed_mentions: data.allowed_mentions ?? message.allowed_mentions,
      ...(files === undefined ? {} : { files }),
    };
  };

  /**
   * 追加のメッセージを受け取る。本人にだけ見えるものだけを記録する。
   */
  const applyFollowup = (data: MessageData): void => {
    if (((data.flags ?? 0) & FLAG_EPHEMERAL) !== 0) ephemerals.push(data.content ?? "");
  };

  /**
   * webhook の送り先を区別するため、interaction ごとに新しい token を作る。
   */
  const nextToken = (): string => {
    tokenCount += 1;
    const token = `token-${tokenCount}`;
    rest.register(token, {
      editOriginal: applyEdit,
      followup: applyFollowup,
      getOriginal: () => message,
    });
    return token;
  };

  /**
   * interaction への最初の応答を画面に反映する。
   */
  const applyResponse = (response: InteractionResponse | undefined): void => {
    if (response === undefined) throw new Error("disact がこの操作を処理しませんでした");
    modal = undefined;
    if (response.type === 7 && response.data !== undefined) applyEdit(response.data);
    if (response.type === 4 && response.data !== undefined) applyFollowup(response.data);
    if (response.type === 9) modal = response.data;
  };

  // 本物の reply と同じく、コマンドへの応答なら最初の描画でも useInteraction() で実行したユーザーが取れるようにする
  message = await app.renderMessage(view, props, {
    interaction:
      invoker === undefined
        ? undefined
        : createCommandInteraction({ name: view.name, user: invoker, guildId, token: nextToken() }),
    // 本物のコマンドの返信と同じく、自動で defer するまでの時間から余裕を引いた時刻まで Suspense の中身を待つ
    deadline:
      Date.now() + (disactOptions.deferAfterMs ?? DEFAULT_DEFER_AFTER_MS) - SUSPENSE_MARGIN_MS,
    onUpdate: async (updated) => applyEdit(updated),
    fetchCurrent: async () => message,
    waitUntil: tasks.waitUntil,
  });

  const contents = () => collectContents(message.components);
  const debug = (): string =>
    [
      formatMessage(message.components),
      ...(message.files === undefined ? [] : [formatFiles(message.files)]),
      ...(modal === undefined ? [] : [formatModal(modal)]),
    ].join("\n\n");

  /**
   * 見つからなかったときの例外を作る。現在の表示を含める。
   */
  const notFound = (what: string): Error => new Error(`${what}が見つかりません。\n\n${debug()}`);

  /**
   * 見つかるまで待つ。応答の後の処理を進めながら、少しずつ待って探し直す。
   */
  const waitFor = async <T>(
    query: () => T | undefined,
    what: string,
    findOptions: FindOptions = {},
  ): Promise<T> => {
    const until = Date.now() + (findOptions.timeout ?? DEFAULT_FIND_TIMEOUT_MS);
    for (;;) {
      const found = query();
      if (found !== undefined) return found;
      if (Date.now() > until) throw notFound(what);
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  };

  const queryByText = (matcher: TextMatcher) =>
    contents().texts.find((text) => matchesText(text, matcher));
  const queryButton = (label: TextMatcher) =>
    contents().buttons.find((button) => matchesText(button.label ?? "", label));
  const querySelect = (placeholder?: TextMatcher) =>
    contents().selects.find(
      (select) => placeholder === undefined || matchesText(select.placeholder ?? "", placeholder),
    );

  const screen: Screen = {
    get message() {
      return message;
    },
    get modal() {
      return modal;
    },
    ephemerals: () => [...ephemerals],
    texts: () => [...contents().texts],
    files: () => [...(message.files ?? [])],
    getByText: (matcher) =>
      queryByText(matcher) ?? throwError(notFound(`テキスト ${String(matcher)} `)),
    queryByText,
    findByText: (matcher, findOptions) =>
      waitFor(() => queryByText(matcher), `テキスト ${String(matcher)} `, findOptions),
    getButton: (label) => queryButton(label) ?? throwError(notFound(`ボタン ${String(label)} `)),
    queryButton,
    findButton: (label, findOptions) =>
      waitFor(() => queryButton(label), `ボタン ${String(label)} `, findOptions),
    getSelect: (placeholder) =>
      querySelect(placeholder) ??
      throwError(
        notFound(`セレクトメニュー ${placeholder === undefined ? "" : String(placeholder)} `),
      ),
    querySelect,
    debug,
  };

  const user: UserEvents = {
    click: async (target, clickOptions = {}) => {
      const button =
        typeof target === "object" && "style" in target ? target : screen.getButton(target);
      if (button.customId === undefined)
        throw new Error("このボタンは interaction を送りません（リンクなど）");
      if (button.disabled) throw new Error(`ボタン ${button.label ?? ""} は無効になっています`);
      applyResponse(
        await app.dispatchComponent(
          createComponentInteraction({
            customId: button.customId,
            componentType: 2,
            message,
            user: clickOptions.as ?? defaultUser,
            invoker,
            guildId,
            token: nextToken(),
          }),
          tasks,
        ),
      );
    },
    select: async (target, values, selectOptions = {}) => {
      const select =
        typeof target === "object" && !(target instanceof RegExp)
          ? target
          : screen.getSelect(target);
      if (select.disabled) throw new Error("このセレクトメニューは無効になっています");
      applyResponse(
        await app.dispatchComponent(
          createComponentInteraction({
            customId: select.customId,
            componentType: select.type,
            values,
            resolved: selectOptions.resolved,
            message,
            user: selectOptions.as ?? defaultUser,
            invoker,
            guildId,
            token: nextToken(),
          }),
          tasks,
        ),
      );
    },
    submitModal: async (values, submitOptions = {}) => {
      if (modal === undefined) throw new Error("modal が開いていません");
      applyResponse(
        await app.dispatchModalSubmit(
          createModalSubmitInteraction({
            modal,
            values,
            resolved: submitOptions.resolved,
            message,
            user: submitOptions.as ?? defaultUser,
            invoker,
            guildId,
            token: nextToken(),
          }),
          tasks,
        ),
      );
    },
    closeModal: () => {
      modal = undefined;
    },
  };

  return { screen, user, settle: tasks.drain };
};

/**
 * 式の中で例外を投げる。
 */
const throwError = (error: Error): never => {
  throw error;
};
