import type {
  APIChatInputApplicationCommandInteractionDataResolved,
  APIApplicationCommandInteractionDataOption,
  APIInteraction,
  APIInteractionDataResolved,
  APIModalInteractionResponseCallbackData,
  APIUser,
} from "discord-api-types/v10";
import type { MessageFile, SerializedMessage } from "../core/components/message.ts";
import {
  createDisact,
  DEFAULT_DEFER_AFTER_MS,
  type Disact,
  type DisactOptions,
  SUSPENSE_MARGIN_MS,
} from "../runtime/app.ts";
import { createBackgroundTasks } from "../runtime/background.ts";
import type { InteractionResponse, MessageData } from "../runtime/message-body.ts";
import { createInteractionRouter, type InteractionRouterOptions } from "../runtime/router.ts";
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
  type MenuItemInfo,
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

export interface RenderCommandOptions extends Omit<DisactOptions, "views" | "rest"> {
  /** コマンドの返信などで描画する view */
  readonly views: DisactOptions["views"];
  /** createInteractionHandler に渡すものと同じ、コマンド名ごとの handler */
  readonly commands: InteractionRouterOptions["commands"];
  /** disact が処理しなかった interaction の応答を作る */
  readonly fallback?: InteractionRouterOptions["fallback"];
  /** コマンドを実行して操作するユーザー。省略時は TEST_USER */
  readonly user?: APIUser;
  readonly guildId?: string;
  /** コマンドのオプション（discord-api-types の形） */
  readonly options?: readonly APIApplicationCommandInteractionDataOption[];
  /** user などのオプションで指定したものの解決済みの情報 */
  readonly resolved?: APIChatInputApplicationCommandInteractionDataResolved;
}

export interface RenderCommandResult extends RenderViewResult {
  /** コマンドへの最初の応答 */
  readonly response: InteractionResponse;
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
  /** ラベルが照合に一致する OverflowMenu の項目を返す。無ければ例外 */
  readonly getMenuItem: (label: TextMatcher) => MenuItemInfo;
  readonly queryMenuItem: (label: TextMatcher) => MenuItemInfo | undefined;
  /** placeholder が照合に一致する（省略時は最初の）セレクトメニューを返す。無ければ例外 */
  readonly getSelect: (placeholder?: TextMatcher) => SelectInfo;
  readonly querySelect: (placeholder?: TextMatcher) => SelectInfo | undefined;
  /** メッセージ（と開いている modal）の構造をテキストで返す */
  readonly debug: () => string;
}

/** ユーザーの操作をシミュレートする。応答が返った時点で戻り、その後の更新は findBy... で待つ */
export interface UserEvents {
  /** ボタンか OverflowMenu の項目を押す。ラベルで探すときはボタンを先に探す */
  readonly click: (
    target: TextMatcher | ButtonInfo | MenuItemInfo,
    options?: { as?: APIUser },
  ) => Promise<void>;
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

/** renderView と renderCommand の共通のオプション */
interface SessionOptions extends Omit<DisactOptions, "views" | "rest"> {
  /** 操作するユーザー。省略時は TEST_USER */
  readonly user?: APIUser;
  readonly guildId?: string;
}

/** 画面の状態と、interaction を送って画面に反映する操作 */
interface Session {
  readonly app: Disact;
  readonly result: RenderViewResult;
  /** 表示中のメッセージを置き換える */
  readonly show: (message: SerializedMessage) => void;
  /** 表示中のメッセージを編集の内容で更新する */
  readonly edit: (data: MessageData) => void;
  /** webhook の送り先を区別するため、interaction ごとに新しい token を作る */
  readonly nextToken: () => string;
  /** interaction への最初の応答を画面に反映する */
  readonly applyResponse: (response: InteractionResponse | undefined) => void;
  /** interaction を振り分けて、最初の応答を返す */
  readonly route: (interaction: APIInteraction) => Promise<InteractionResponse | undefined>;
  readonly tasks: ReturnType<typeof createBackgroundTasks>;
}

/**
 * Discord REST のモックと app を作り、画面の状態と操作をまとめる。
 * invoker はメッセージを作ったコマンドを実行したユーザー（部品の操作の interaction に入れる）。
 */
const createSession = (
  options: SessionOptions & {
    readonly views: DisactOptions["views"];
    readonly router?: InteractionRouterOptions;
    readonly invoker: () => APIUser | undefined;
  },
): Session => {
  const {
    views,
    router: routerOptions = {},
    invoker: invokerOf,
    user: defaultUser,
    guildId,
    ...disactOptions
  } = options;
  const rest = createMockRest();
  const tasks = createBackgroundTasks(disactOptions.onError);
  const app = createDisact({
    store: createMemoryStateStore(),
    ...disactOptions,
    views,
    // 429 の再試行で実際に待たないようにする
    rest: { fetch: rest.fetch, sleep: async () => {} },
  });
  const route = createInteractionRouter(app, routerOptions);

  let message: SerializedMessage = { flags: 0, components: [], allowed_mentions: { parse: [] } };
  let modal: APIModalInteractionResponseCallbackData | undefined;
  const ephemerals: string[] = [];
  let tokenCount = 0;

  /**
   * 表示中のメッセージを、編集や更新の内容で置き換える。
   */
  const applyEdit = (data: MessageData): void => {
    if (data.components === undefined && data.content !== undefined) {
      // defer した後の reject など、テキストだけの編集は本人にだけ見えるメッセージとして記録する
      ephemerals.push(data.content);
      return;
    }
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
    if (response.type === 4 && response.data !== undefined) {
      // 部品を含む返信（コマンドや modal の submit への返信）は新しいメッセージとして表示し、
      // テキストだけの返信（エラーや拒否）は本人にだけ見えるメッセージとして記録する
      if ((response.data.components ?? []).length > 0) {
        message = { flags: 0, components: [], allowed_mentions: { parse: [] } };
        applyEdit(response.data);
      } else {
        applyFollowup(response.data);
      }
    }
    // コマンドの defer。返信は webhook での編集で届く
    if (response.type === 5) {
      message = { flags: 0, components: [], allowed_mentions: { parse: [] } };
    }
    if (response.type === 9) modal = response.data;
  };

  /**
   * interaction を振り分けて、最初の応答を画面に反映する。
   */
  const dispatch = async (interaction: APIInteraction): Promise<void> => {
    applyResponse(await route(interaction, tasks));
  };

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
  const queryMenuItem = (label: TextMatcher) =>
    contents().menuItems.find((item) => matchesText(item.label, label));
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
    getMenuItem: (label) =>
      queryMenuItem(label) ?? throwError(notFound(`メニューの項目 ${String(label)} `)),
    queryMenuItem,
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
      const found: ButtonInfo | MenuItemInfo =
        typeof target === "object" && "style" in target
          ? target
          : (queryButton(target) ?? queryMenuItem(target) ?? screen.getButton(target));
      // MenuItemInfo にだけ group がある
      const componentType = "group" in found ? 26 : 2;
      if (found.customId === undefined)
        throw new Error("このボタンは interaction を送りません（リンクなど）");
      if (found.disabled) throw new Error(`ボタン ${found.label ?? ""} は無効になっています`);
      await dispatch(
        createComponentInteraction({
          customId: found.customId,
          componentType,
          message,
          user: clickOptions.as ?? defaultUser,
          invoker: invokerOf(),
          guildId,
          token: nextToken(),
        }),
      );
    },
    select: async (target, values, selectOptions = {}) => {
      const select =
        typeof target === "object" && !(target instanceof RegExp)
          ? target
          : screen.getSelect(target);
      if (select.disabled) throw new Error("このセレクトメニューは無効になっています");
      await dispatch(
        createComponentInteraction({
          customId: select.customId,
          componentType: select.type,
          values,
          resolved: selectOptions.resolved,
          message,
          user: selectOptions.as ?? defaultUser,
          invoker: invokerOf(),
          guildId,
          token: nextToken(),
        }),
      );
    },
    submitModal: async (values, submitOptions = {}) => {
      if (modal === undefined) throw new Error("modal が開いていません");
      await dispatch(
        createModalSubmitInteraction({
          modal,
          values,
          resolved: submitOptions.resolved,
          message,
          user: submitOptions.as ?? defaultUser,
          invoker: invokerOf(),
          guildId,
          token: nextToken(),
        }),
      );
    },
    closeModal: () => {
      modal = undefined;
    },
  };

  return {
    app,
    result: { screen, user, settle: tasks.drain },
    show: (next) => {
      message = next;
    },
    edit: applyEdit,
    nextToken,
    applyResponse,
    route: (interaction) => route(interaction, tasks),
    tasks,
  };
}; /**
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
  const { views = [], invoker: invokerOption, ...sessionOptions } = options;
  const invoker =
    invokerOption === null ? undefined : (invokerOption ?? sessionOptions.user ?? TEST_USER);
  const session = createSession({
    ...sessionOptions,
    views: [view, ...views.filter((other) => other.name !== view.name)],
    invoker: () => invoker,
  });
  const { app, nextToken, tasks } = session;
  const { guildId, deferAfterMs } = sessionOptions;

  // 本物の reply と同じく、コマンドへの応答なら最初の描画でも useInteraction() で実行したユーザーが取れるようにする
  session.show(
    await app.renderMessage(view, props, {
      interaction:
        invoker === undefined
          ? undefined
          : createCommandInteraction({
              name: view.name,
              user: invoker,
              guildId,
              token: nextToken(),
            }),
      // 本物のコマンドの返信と同じく、自動で defer するまでの時間から余裕を引いた時刻まで Suspense の中身を待つ
      deadline: Date.now() + (deferAfterMs ?? DEFAULT_DEFER_AFTER_MS) - SUSPENSE_MARGIN_MS,
      onUpdate: async (updated) => session.edit(updated),
      fetchCurrent: async () => session.result.screen.message,
      waitUntil: tasks.waitUntil,
    }),
  );
  return session.result;
};

/**
 * 式の中で例外を投げる。
 */
const throwError = (error: Error): never => {
  throw error;
};

/**
 * スラッシュコマンドを実行し、その応答（返信や modal）を renderView と同じく画面として調べて操作できるようにする。
 * コマンドの handler は createInteractionHandler と同じ振り分けで実行するので、defer や defineCommand の modal も扱える。
 *
 * @example
 * const { screen, user } = await renderCommand("counter", { views: [Counter], commands });
 * await user.click("+1");
 */
export const renderCommand = async (
  name: string,
  options: RenderCommandOptions,
): Promise<RenderCommandResult> => {
  const {
    views,
    commands,
    fallback,
    options: commandOptions,
    resolved,
    ...sessionOptions
  } = options;
  const invoker = sessionOptions.user ?? TEST_USER;
  const session = createSession({
    ...sessionOptions,
    views,
    router: { commands, fallback },
    invoker: () => invoker,
  });
  const response = await session.route(
    createCommandInteraction({
      name,
      user: invoker,
      guildId: sessionOptions.guildId,
      token: session.nextToken(),
      options: commandOptions,
      resolved,
    }),
  );
  if (response === undefined) throw new Error(`コマンド「${name}」は処理されませんでした`);
  session.applyResponse(response);
  return { ...session.result, response };
};
