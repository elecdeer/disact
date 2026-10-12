import {
  type APIInteractionDataResolved,
  type APIInteractionResponse,
  type APIMessage,
  type APIMessageComponentInteraction,
  type APIMessageTopLevelComponent,
  type APIUser,
  type GuildMemberFlags,
  Locale,
} from "discord-api-types/v10";
import type { SerializedMessage } from "../core/components/message.ts";
import type { Disact, RenderMessageOptions } from "../runtime/app.ts";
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
}

/**
 * テスト用に、ボタンやセレクトメニューの interaction を組み立てる。
 */
export const createComponentInteraction = (
  init: ComponentInteractionInit,
): APIMessageComponentInteraction => {
  const user = init.user ?? TEST_USER;
  const channel = { id: "200000000000000001", type: 0 } as const;
  const message: APIMessage = {
    id: "300000000000000001",
    channel_id: channel.id,
    author: { ...TEST_USER, id: "400000000000000001", username: "bot", bot: true },
    content: "",
    timestamp: "2026-01-01T00:00:00.000Z",
    edited_timestamp: null,
    tts: false,
    mention_everyone: false,
    mentions: [],
    mention_roles: [],
    attachments: [],
    embeds: [],
    pinned: false,
    type: 0,
    flags: init.message.flags,
    components: init.message.components,
    interaction_metadata:
      init.invoker === undefined
        ? undefined
        : {
            id: "500000000000000001",
            type: 2,
            user: init.invoker,
            authorizing_integration_owners: {},
          },
  };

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
    id: "600000000000000001",
    application_id: "400000000000000001",
    type: 3,
    token: "test-token",
    version: 1,
    app_permissions: "0",
    locale: init.locale ?? Locale.Japanese,
    entitlements: [],
    authorizing_integration_owners: {},
    attachment_size_limit: 0,
    channel,
    channel_id: channel.id,
    message,
  } satisfies Partial<APIMessageComponentInteraction>;

  // data の component_type と values / resolved の対応は上で作り分けているが、
  // union のまま組み立てるため型を合わせる
  const dataTyped = data as APIMessageComponentInteraction["data"];
  return init.guildId === undefined
    ? { ...common, data: dataTyped, user }
    : {
        ...common,
        data: dataTyped,
        guild_id: init.guildId,
        member: {
          user,
          roles: [],
          joined_at: "2026-01-01T00:00:00.000Z",
          deaf: false,
          mute: false,
          // フラグが何も立っていない状態。GuildMemberFlags には 0 の値が定義されていない
          flags: 0 as GuildMemberFlags,
          permissions: "0",
        },
      };
};

/** createTestSession の操作の結果 */
export interface InteractionResult {
  readonly response: APIInteractionResponse | undefined;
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

  const dispatch: TestSession["dispatch"] = async (init) => {
    const response = await app.dispatchComponent(
      createComponentInteraction({
        ...init,
        user: init.user ?? options.user,
        message,
        invoker,
        guildId: options.guildId,
      }),
    );
    if (response?.type === 7 && response.data !== undefined) {
      const { flags = message.flags, components = message.components } = response.data;
      message = { ...message, flags, components };
    }
    return { response };
  };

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
