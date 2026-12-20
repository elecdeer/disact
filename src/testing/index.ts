import {
  type APIApplicationCommandInteractionDataOption,
  type APIChatInputApplicationCommandInteraction,
  type APIChatInputApplicationCommandInteractionDataResolved,
  type APIComponentInLabel,
  type APIInteractionDataResolved,
  type APIMessage,
  type APIMessageComponentInteraction,
  type APIMessageTopLevelComponent,
  type APIModalInteractionResponseCallbackData,
  type APIModalSubmission,
  type APIModalSubmitInteraction,
  type APIUser,
  type GuildMemberFlags,
  Locale,
  type ModalSubmitComponent,
} from "discord-api-types/v10";
import type { SerializedMessage } from "../core/components/message.ts";
import type { Disact, RenderMessageOptions } from "../runtime/app.ts";
import type { InteractionResponse } from "../runtime/message-body.ts";
import { resolveMessageFiles, TEST_CHANNEL_ID, withDiscordAttachments } from "./attachments.ts";
import type { ViewDefinition } from "../runtime/view.ts";

/** テスト用の既定のユーザー */
export const TEST_USER: APIUser = {
  id: "100000000000000001",
  username: "tester",
  discriminator: "0",
  global_name: "Tester",
  avatar: null,
};

export interface ComponentInteractionInit {
  readonly customId: string;
  /** 押した部品の type（2: Button, 3: StringSelect, 5: UserSelect, ...） */
  readonly componentType: 2 | 3 | 5 | 6 | 7 | 8;
  /** セレクトメニューで選んだ値 */
  readonly values?: readonly string[];
  /** UserSelect などで選んだ値の解決済みの情報 */
  readonly resolved?: APIInteractionDataResolved;
  /** 操作したユーザー。省略時は TEST_USER */
  readonly user?: APIUser;
  /** 押された部品を含むメッセージ */
  readonly message: SerializedMessage;
  /** メッセージを作ったコマンドを実行したユーザー。省略時はコマンドへの応答でないメッセージになる */
  readonly invoker?: APIUser;
  readonly guildId?: string;
  readonly locale?: Locale;
  /** interaction token。webhook での編集を区別したいときに指定する。省略時は "test-token" */
  readonly token?: string;
}

const CHANNEL = { id: TEST_CHANNEL_ID, type: 0 } as const;
const MEMBER_FIELDS = {
  roles: [],
  joined_at: "2026-01-01T00:00:00.000Z",
  deaf: false,
  mute: false,
  // フラグが何も立っていない状態。GuildMemberFlags には 0 の値が定義されていない
  flags: 0 as GuildMemberFlags,
  permissions: "0",
};

/**
 * テスト用に、Bot が送ったメッセージを組み立てる。
 */
const createTestMessage = (
  message: SerializedMessage,
  invoker: APIUser | undefined,
): APIMessage => ({
  id: "300000000000000001",
  channel_id: CHANNEL.id,
  author: { ...TEST_USER, id: "400000000000000001", username: "bot", bot: true },
  content: "",
  timestamp: "2026-01-01T00:00:00.000Z",
  edited_timestamp: null,
  tts: false,
  mention_everyone: false,
  mentions: [],
  mention_roles: [],
  embeds: [],
  pinned: false,
  type: 0,
  // Discord と同じく、Components V2 では部品から参照している添付を部品の attachment_id に入れる（attachments は空）
  ...withDiscordAttachments(
    { flags: message.flags, components: message.components },
    message.files,
  ),
  interaction_metadata:
    invoker === undefined
      ? undefined
      : { id: "500000000000000001", type: 2, user: invoker, authorizing_integration_owners: {} },
});

/**
 * interaction に共通のフィールドを組み立てる。
 */
const interactionCommon = (locale: Locale | undefined, token: string | undefined) => ({
  id: "600000000000000001",
  application_id: "400000000000000001",
  token: token ?? "test-token",
  version: 1 as const,
  app_permissions: "0",
  locale: locale ?? Locale.Japanese,
  entitlements: [],
  authorizing_integration_owners: {},
  attachment_size_limit: 0,
  channel: CHANNEL,
  channel_id: CHANNEL.id,
});

/**
 * テスト用に、ボタンやセレクトメニューの interaction を組み立てる。
 */
export const createComponentInteraction = (
  init: ComponentInteractionInit,
): APIMessageComponentInteraction => {
  const user = init.user ?? TEST_USER;
  const data =
    init.componentType === 2
      ? { component_type: 2, custom_id: init.customId }
      : {
          component_type: init.componentType,
          custom_id: init.customId,
          values: [...(init.values ?? [])],
          resolved: init.resolved ?? {},
        };
  const common = {
    ...interactionCommon(init.locale, init.token),
    type: 3,
    message: createTestMessage(init.message, init.invoker),
  } satisfies Partial<APIMessageComponentInteraction>;

  // data の component_type と values / resolved の対応は上で作り分けているが、
  // union のまま組み立てるため型を合わせる
  const dataTyped = data as APIMessageComponentInteraction["data"];
  return init.guildId === undefined
    ? { ...common, data: dataTyped, user }
    : { ...common, data: dataTyped, guild_id: init.guildId, member: { user, ...MEMBER_FIELDS } };
};

export interface CommandInteractionInit {
  /** コマンド名 */
  readonly name: string;
  /** コマンドを実行したユーザー。省略時は TEST_USER */
  readonly user?: APIUser;
  readonly guildId?: string;
  readonly locale?: Locale;
  /** interaction token。省略時は "test-token" */
  readonly token?: string;
  /** コマンドのオプション（discord-api-types の形） */
  readonly options?: readonly APIApplicationCommandInteractionDataOption[];
  /** user などのオプションで指定したものの解決済みの情報 */
  readonly resolved?: APIChatInputApplicationCommandInteractionDataResolved;
}

/**
 * テスト用に、スラッシュコマンドの interaction を組み立てる。
 */
export const createCommandInteraction = (
  init: CommandInteractionInit,
): APIChatInputApplicationCommandInteraction => {
  const user = init.user ?? TEST_USER;
  const common = {
    ...interactionCommon(init.locale, init.token),
    type: 2,
    data: {
      id: "700000000000000001",
      name: init.name,
      type: 1,
      ...(init.options === undefined ? {} : { options: [...init.options] }),
      ...(init.resolved === undefined ? {} : { resolved: init.resolved }),
    },
  } satisfies Partial<APIChatInputApplicationCommandInteraction>;
  return init.guildId === undefined
    ? { ...common, user }
    : { ...common, guild_id: init.guildId, member: { user, ...MEMBER_FIELDS } };
};

/** modal の入力欄に入れる値。TextInput と RadioGroup は文字列、選択系は値の配列、Checkbox は真偽値 */
export type ModalInputValue = string | readonly string[] | boolean | undefined;

export interface ModalSubmitInteractionInit {
  /** 開かれた modal */
  readonly modal: APIModalInteractionResponseCallbackData;
  /** 入力欄の name ごとの値。省略した入力欄は空のまま送る */
  readonly values: Readonly<Record<string, ModalInputValue>>;
  /** UserSelect や FileUpload で選んだ値の解決済みの情報 */
  readonly resolved?: APIInteractionDataResolved;
  readonly user?: APIUser;
  /** modal を開いたボタンを含むメッセージ。コマンドから開いた modal なら省略する */
  readonly message?: SerializedMessage;
  readonly invoker?: APIUser;
  readonly guildId?: string;
  readonly locale?: Locale;
  /** interaction token。webhook での編集を区別したいときに指定する。省略時は "test-token" */
  readonly token?: string;
}

/**
 * modal の入力欄に、送信する値を入れる。
 */
const submittedComponent = (
  component: APIComponentInLabel,
  value: ModalInputValue,
  id: number,
): ModalSubmitComponent => {
  const values = Array.isArray(value) ? [...value] : [];
  switch (component.type) {
    case 4:
      return {
        type: 4,
        id,
        custom_id: component.custom_id,
        value: typeof value === "string" ? value : "",
      };
    case 21:
      return {
        type: 21,
        id,
        custom_id: component.custom_id,
        value: typeof value === "string" ? value : null,
      };
    case 23:
      return { type: 23, id, custom_id: component.custom_id, value: value === true };
    case 3:
      return { type: 3, id, custom_id: component.custom_id, values };
    case 5:
      return { type: 5, id, custom_id: component.custom_id, values };
    case 6:
      return { type: 6, id, custom_id: component.custom_id, values };
    case 7:
      return { type: 7, id, custom_id: component.custom_id, values };
    case 8:
      return { type: 8, id, custom_id: component.custom_id, values };
    case 19:
      return { type: 19, id, custom_id: component.custom_id, values };
    case 22:
      return { type: 22, id, custom_id: component.custom_id, values };
    default:
      throw new Error("modal の入力欄の種類に対応していません");
  }
};

interface ComponentNode {
  readonly id?: number;
  readonly component?: ComponentNode;
  readonly components?: readonly ComponentNode[];
}

/**
 * modal の部品の id を、Discord と同じ規則で決める。
 * Discord は id を省いた部品に、出てくる順（親が先）に 1 から番号を振り、明示された id の番号は飛ばす。
 */
const componentIds = (components: readonly ComponentNode[]): Map<ComponentNode, number> => {
  const order: ComponentNode[] = [];
  const walk = (node: ComponentNode): void => {
    order.push(node);
    if (node.component !== undefined) walk(node.component);
    for (const child of node.components ?? []) walk(child);
  };
  for (const component of components) walk(component);
  const explicit = new Set(order.flatMap((node) => (node.id === undefined ? [] : [node.id])));
  const ids = new Map<ComponentNode, number>();
  let next = 1;
  for (const node of order) {
    if (node.id !== undefined) {
      ids.set(node, node.id);
      continue;
    }
    while (explicit.has(next)) next += 1;
    ids.set(node, next);
    next += 1;
  }
  return ids;
};

/**
 * テスト用に、modal の submit の interaction を組み立てる。
 */
export const createModalSubmitInteraction = (
  init: ModalSubmitInteractionInit,
): APIModalSubmitInteraction => {
  const user = init.user ?? TEST_USER;
  const ids = componentIds(init.modal.components);
  const idOf = (component: ComponentNode): number => ids.get(component) ?? 0;
  const data: APIModalSubmission = {
    custom_id: init.modal.custom_id,
    components: init.modal.components.flatMap((component) =>
      component.type === 18
        ? [
            {
              type: 18,
              id: idOf(component),
              component: submittedComponent(
                component.component,
                init.values[component.component.custom_id],
                idOf(component.component),
              ),
            },
          ]
        : [],
    ),
    resolved: init.resolved,
  };
  const common = {
    ...interactionCommon(init.locale, init.token),
    type: 5,
    data,
    ...(init.message === undefined
      ? {}
      : { message: createTestMessage(init.message, init.invoker) }),
  } satisfies Partial<APIModalSubmitInteraction>;
  return init.guildId === undefined
    ? { ...common, user }
    : { ...common, guild_id: init.guildId, member: { user, ...MEMBER_FIELDS } };
};

/** createTestSession の操作の結果 */
export interface InteractionResult {
  readonly response: InteractionResponse | undefined;
}

export interface TestSessionOptions extends RenderMessageOptions {
  /** 操作するユーザー。省略時は TEST_USER */
  readonly user?: APIUser;
  /** メッセージを作ったコマンドを実行したユーザー。省略時は user */
  readonly invoker?: APIUser | null;
  readonly guildId?: string;
}

/**
 * view を描画して、ボタンを押すなどの操作をシミュレートするテスト用のセッション。
 */
export interface TestSession {
  /** 現在表示されているメッセージ */
  readonly message: SerializedMessage;
  /** ラベルが一致するボタンを押す */
  click(label: string, options?: { user?: APIUser }): Promise<InteractionResult>;
  /** placeholder が一致する（省略時は最初の）StringSelect で値を選ぶ */
  select(
    values: readonly string[],
    options?: { placeholder?: string; user?: APIUser },
  ): Promise<InteractionResult>;
  /** custom_id を指定して interaction を送る */
  dispatch(
    init: Omit<ComponentInteractionInit, "message" | "invoker" | "guildId">,
  ): Promise<InteractionResult>;
  /** 開いている modal。開いていなければ undefined */
  readonly modal: APIModalInteractionResponseCallbackData | undefined;
  /** 開いている modal に値を入れて送信する */
  submitModal(
    values: Readonly<Record<string, ModalInputValue>>,
    options?: { resolved?: APIInteractionDataResolved; user?: APIUser },
  ): Promise<InteractionResult>;
  /** メッセージ内のテキスト（TextDisplay の内容）を順に返す */
  texts(): string[];
}

/**
 * view を描画してテスト用のセッションを始める。
 */
export const createTestSession = async <P extends object>(
  app: Disact,
  view: ViewDefinition<P>,
  props: P,
  options: TestSessionOptions = {},
): Promise<TestSession> => {
  let message = await app.renderMessage(view, props, options);
  const invoker =
    options.invoker === null ? undefined : (options.invoker ?? options.user ?? TEST_USER);

  let modal: APIModalInteractionResponseCallbackData | undefined;

  /**
   * 応答を、表示中のメッセージと modal に反映する。
   */
  const apply = (response: InteractionResponse | undefined): InteractionResult => {
    if (response?.type === 7 && response.data !== undefined) {
      const { flags = message.flags, components = message.components } = response.data;
      const files = resolveMessageFiles(response.data, message.files);
      message =
        files === undefined
          ? { ...message, flags, components }
          : { ...message, flags, components, files };
    }
    modal = response?.type === 9 ? response.data : undefined;
    return { response };
  };

  const dispatch: TestSession["dispatch"] = async (init) =>
    apply(
      await app.dispatchComponent(
        createComponentInteraction({
          ...init,
          user: init.user ?? options.user,
          message,
          invoker,
          guildId: options.guildId,
        }),
      ),
    );

  return {
    get message() {
      return message;
    },
    async click(label, clickOptions = {}) {
      const button = findComponent(message.components, (component) =>
        component.type === 2 && "label" in component && component.label === label
          ? component
          : undefined,
      );
      if (button === undefined || !("custom_id" in button)) {
        throw new Error(`ラベルが「${label}」のボタンが見つかりません`);
      }
      return dispatch({ customId: button.custom_id, componentType: 2, user: clickOptions.user });
    },
    async select(values, selectOptions = {}) {
      const select = findComponent(message.components, (component) =>
        component.type === 3 &&
        (selectOptions.placeholder === undefined ||
          component.placeholder === selectOptions.placeholder)
          ? component
          : undefined,
      );
      if (select === undefined) {
        throw new Error(`StringSelect が見つかりません: ${selectOptions.placeholder ?? ""}`);
      }
      return dispatch({
        customId: select.custom_id,
        componentType: 3,
        values,
        user: selectOptions.user,
      });
    },
    dispatch,
    get modal() {
      return modal;
    },
    async submitModal(values, submitOptions = {}) {
      if (modal === undefined) throw new Error("modal が開いていません");
      return apply(
        await app.dispatchModalSubmit(
          createModalSubmitInteraction({
            modal,
            values,
            resolved: submitOptions.resolved,
            user: submitOptions.user ?? options.user,
            message,
            invoker,
            guildId: options.guildId,
          }),
        ),
      );
    },
    texts() {
      const result: string[] = [];
      findComponent(message.components, (component) => {
        if (component.type === 10) result.push(component.content);
        return undefined;
      });
      return result;
    },
  };
};

type AnyComponent =
  | APIMessageTopLevelComponent
  | Extract<APIMessageTopLevelComponent, { components: unknown }>["components"][number];

/**
 * メッセージのコンポーネントを深さ優先でたどり、pick が値を返した最初のものを返す。
 */
const findComponent = <T>(
  components: readonly unknown[],
  pick: (component: AnyComponent) => T | undefined,
): T | undefined => {
  for (const component of components) {
    if (!isComponent(component)) continue;
    const picked = pick(component);
    if (picked !== undefined) return picked;
    const children: unknown[] = [];
    if ("components" in component && Array.isArray(component.components)) {
      children.push(...component.components);
    }
    if ("accessory" in component) children.push(component.accessory);
    const found = findComponent(children, pick);
    if (found !== undefined) return found;
  }
  return undefined;
};

/**
 * 値がコンポーネントの JSON かどうかを判定する。
 */
const isComponent = (value: unknown): value is AnyComponent => {
  return (
    typeof value === "object" && value !== null && "type" in value && typeof value.type === "number"
  );
};

export { createMockRest, type MockRest, type MockWebhookHandlers } from "./mock-rest.ts";
export {
  type ButtonInfo,
  collectContents,
  formatMessage,
  formatModal,
  type MessageContents,
  type SelectInfo,
  type SelectOptionInfo,
  type TextMatcher,
} from "./queries.ts";
export {
  type FindOptions,
  renderCommand,
  type RenderCommandOptions,
  type RenderCommandResult,
  renderView,
  type RenderViewOptions,
  type RenderViewResult,
  type Screen,
  type UserEvents,
} from "./render-view.ts";
// シミュレータなどのデバッグ用に、custom_id の中身を読めるようにする
export { type CustomIdData, decodeCustomId, isDisactCustomId } from "../runtime/custom-id.ts";
