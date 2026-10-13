import { type KeyObject, sign } from "node:crypto";
import type {
  SimAction,
  SimChannel,
  SimCommand,
  SimLogEntry,
  SimMessage,
  SimModal,
  SimModalValue,
  SimRole,
  SimState,
  SimUser,
} from "../shared/types.ts";

const APPLICATION_ID = "900000000000000001";
const GUILD_ID = "800000000000000001";
const BOT_USER = {
  id: APPLICATION_ID,
  username: "disact-bot",
  discriminator: "0",
  global_name: "Bot",
  avatar: null,
  bot: true,
};
const FLAG_EPHEMERAL = 1 << 6;
const MAX_LOGS = 200;

const USERS: readonly SimUser[] = [
  {
    id: "100000000000000001",
    username: "tester",
    globalName: "テスター",
    roles: ["700000000000000001"],
  },
  {
    id: "100000000000000002",
    username: "other",
    globalName: "ほかの人",
    roles: ["700000000000000002"],
  },
];
const DEFAULT_USER: SimUser = USERS[0] ?? {
  id: "100000000000000001",
  username: "tester",
  globalName: "テスター",
  roles: [],
};
const ROLES: readonly SimRole[] = [
  { id: "700000000000000001", name: "管理者", color: 0xe74c3c },
  { id: "700000000000000002", name: "メンバー", color: 0x3498db },
];
const CHANNELS: readonly SimChannel[] = [
  { id: "600000000000000001", name: "general" },
  { id: "600000000000000002", name: "random" },
];

/** interaction token ごとの、応答や webhook の宛先 */
interface TokenContext {
  readonly userId: string;
  readonly channelId: string;
  readonly kind: "command" | "component" | "modal";
  readonly commandName: string | undefined;
  /** ボタンなどを押したメッセージ */
  readonly sourceMessageId: string | undefined;
  /** 「元のメッセージ」（webhook の @original）。応答の種類で決まる */
  originalMessageId: string | undefined;
}

/** Discord API の呼び出しへの応答 */
export interface ApiResponse {
  readonly status: number;
  readonly body: unknown;
}

export interface SimulatorOptions {
  /** Bot の Interactions Endpoint URL */
  readonly botUrl: string;
  readonly privateKey: KeyObject;
  readonly publicKeyHex: string;
  /** Bot への送信に使う fetch。テストで差し替える */
  readonly fetch?: typeof fetch;
}

export interface Simulator {
  readonly getState: () => SimState;
  /** 状態が変わったときに呼ばれる。戻り値で登録を解除する */
  readonly subscribe: (listener: (state: SimState) => void) => () => void;
  /** UI からの操作を処理する */
  readonly handleAction: (action: SimAction) => Promise<void>;
  /** Bot からの Discord API の呼び出しを処理する。対応していないものは undefined */
  readonly handleDiscordApi: (
    method: string,
    path: string,
    body: unknown,
  ) => ApiResponse | undefined;
}

/**
 * 値がオブジェクトか判定する。
 */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * シミュレータを作る。
 */
export const createSimulator = (options: SimulatorOptions): Simulator => {
  const fetchImpl = options.fetch ?? fetch;
  let nextId = 1_000_000_000_000_000_000n;
  let logId = 0;
  const newId = (): string => {
    nextId += 1n;
    return nextId.toString();
  };

  let commands: SimCommand[] = [];
  let messages: SimMessage[] = [];
  let modals: Record<string, SimModal> = {};
  let logs: SimLogEntry[] = [];
  const tokens = new Map<string, TokenContext>();
  const listeners = new Set<(state: SimState) => void>();

  const getState = (): SimState => ({
    botUrl: options.botUrl,
    publicKey: options.publicKeyHex,
    applicationId: APPLICATION_ID,
    users: USERS,
    roles: ROLES,
    channels: CHANNELS,
    commands,
    messages,
    modals,
    logs,
  });

  const notify = (): void => {
    const state = getState();
    for (const listener of listeners) listener(state);
  };

  const log = (direction: SimLogEntry["direction"], summary: string, payload: unknown): void => {
    logId += 1;
    logs = [...logs, { id: logId, time: Date.now(), direction, summary, payload }].slice(-MAX_LOGS);
  };

  const userOf = (id: string): SimUser => USERS.find((user) => user.id === id) ?? DEFAULT_USER;

  // ---------------------------------------------------------------- Discord の JSON への変換

  const apiUser = (user: SimUser) => ({
    id: user.id,
    username: user.username,
    discriminator: "0",
    global_name: user.globalName,
    avatar: null,
  });

  const apiMember = (user: SimUser) => ({
    user: apiUser(user),
    roles: user.roles,
    joined_at: "2026-01-01T00:00:00.000Z",
    deaf: false,
    mute: false,
    flags: 0,
    permissions: "0",
  });

  const apiRole = (role: SimRole) => ({
    id: role.id,
    name: role.name,
    color: role.color,
    hoist: false,
    icon: null,
    unicode_emoji: null,
    position: 1,
    permissions: "0",
    managed: false,
    mentionable: true,
    flags: 0,
  });

  const apiChannel = (channel: SimChannel) => ({
    id: channel.id,
    name: channel.name,
    type: 0,
    permissions: "0",
  });

  const apiMessage = (message: SimMessage) => ({
    id: message.id,
    channel_id: message.channelId,
    author: BOT_USER,
    content: message.content ?? "",
    timestamp: new Date(message.createdAt).toISOString(),
    edited_timestamp: null,
    tts: false,
    mention_everyone: false,
    mentions: [],
    mention_roles: [],
    attachments: [],
    embeds: [],
    pinned: false,
    type: message.interaction === undefined ? 0 : 20,
    flags: message.flags,
    components: message.components,
    interaction_metadata:
      message.interaction === undefined
        ? undefined
        : {
            id: newId(),
            type: 2,
            user: apiUser(userOf(message.interaction.userId)),
            authorizing_integration_owners: {},
          },
  });

  /**
   * セレクトメニューで選んだ ID の解決済みの情報を作る。
   */
  const resolvedFor = (componentType: number, values: readonly string[]) => {
    const users = USERS.filter((user) => values.includes(user.id));
    const roles = ROLES.filter((role) => values.includes(role.id));
    const channels = CHANNELS.filter((channel) => values.includes(channel.id));
    const withUsers = componentType === 5 || componentType === 7;
    const withRoles = componentType === 6 || componentType === 7;
    return {
      ...(withUsers
        ? {
            users: Object.fromEntries(users.map((user) => [user.id, apiUser(user)])),
            members: Object.fromEntries(
              users.map((user) => {
                const { user: _, ...member } = apiMember(user);
                return [user.id, member];
              }),
            ),
          }
        : {}),
      ...(withRoles
        ? { roles: Object.fromEntries(roles.map((role) => [role.id, apiRole(role)])) }
        : {}),
      ...(componentType === 8
        ? {
            channels: Object.fromEntries(
              channels.map((channel) => [channel.id, apiChannel(channel)]),
            ),
          }
        : {}),
    };
  };

  /**
   * interaction に共通のフィールドを作り、token の宛先を登録する。
   */
  const interactionBase = (type: number, context: Omit<TokenContext, "originalMessageId">) => {
    const token = `sim-${newId()}`;
    tokens.set(token, { ...context, originalMessageId: undefined });
    const user = userOf(context.userId);
    const channel = CHANNELS.find((item) => item.id === context.channelId) ?? CHANNELS[0];
    return {
      token,
      body: {
        id: newId(),
        application_id: APPLICATION_ID,
        type,
        token,
        version: 1,
        locale: "ja",
        guild_locale: "ja",
        guild_id: GUILD_ID,
        channel: channel === undefined ? undefined : apiChannel(channel),
        channel_id: context.channelId,
        member: apiMember(user),
        app_permissions: "0",
        entitlements: [],
        authorizing_integration_owners: {},
        attachment_size_limit: 10_000_000,
      },
    };
  };

  // ---------------------------------------------------------------- メッセージの操作

  const addMessage = (
    context: TokenContext,
    data: Record<string, unknown>,
    status: SimMessage["status"],
  ): SimMessage => {
    const flags = typeof data.flags === "number" ? data.flags : 0;
    const message: SimMessage = {
      id: newId(),
      channelId: context.channelId,
      createdAt: Date.now(),
      status,
      flags,
      content: typeof data.content === "string" ? data.content : undefined,
      components: Array.isArray(data.components) ? data.components : [],
      ephemeralTo: (flags & FLAG_EPHEMERAL) !== 0 ? context.userId : undefined,
      interaction:
        context.kind === "command" && context.commandName !== undefined
          ? { userId: context.userId, commandName: context.commandName }
          : undefined,
    };
    messages = [...messages, message];
    return message;
  };

  const editMessage = (id: string, data: Record<string, unknown>): boolean => {
    let found = false;
    messages = messages.map((message) => {
      if (message.id !== id) return message;
      found = true;
      return {
        ...message,
        status: "ok",
        // ephemeral などのフラグは編集で変えられないので、元のフラグを保つ
        flags:
          typeof data.flags === "number"
            ? (message.flags & FLAG_EPHEMERAL) | data.flags
            : message.flags,
        content: typeof data.content === "string" ? data.content : message.content,
        components: Array.isArray(data.components) ? data.components : message.components,
      };
    });
    return found;
  };

  /**
   * interaction への応答（HTTP のレスポンスか callback）を反映する。
   */
  const applyResponse = (token: string, response: unknown): void => {
    const context = tokens.get(token);
    if (context === undefined || !isRecord(response) || typeof response.type !== "number") return;
    const data = isRecord(response.data) ? response.data : {};
    switch (response.type) {
      case 4:
        context.originalMessageId = addMessage(context, data, "ok").id;
        break;
      case 5:
        context.originalMessageId = addMessage(context, data, "thinking").id;
        break;
      case 6:
        context.originalMessageId = context.sourceMessageId;
        break;
      case 7:
        context.originalMessageId = context.sourceMessageId;
        if (context.sourceMessageId !== undefined) editMessage(context.sourceMessageId, data);
        break;
      case 9:
        modals = {
          ...modals,
          [context.userId]: {
            customId: typeof data.custom_id === "string" ? data.custom_id : "",
            title: typeof data.title === "string" ? data.title : "",
            components: Array.isArray(data.components) ? data.components : [],
            sourceMessageId: context.sourceMessageId,
          },
        };
        break;
    }
  };

  /**
   * 署名をつけて interaction を Bot に送り、応答を反映する。
   */
  const send = async (token: string, interaction: Record<string, unknown>, summary: string) => {
    const body = JSON.stringify(interaction);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = sign(null, Buffer.from(timestamp + body), options.privateKey).toString("hex");
    log("→", summary, interaction);
    notify();
    try {
      const response = await fetchImpl(options.botUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature-ed25519": signature,
          "x-signature-timestamp": timestamp,
        },
        body,
      });
      const text = await response.text();
      const parsed: unknown = text === "" ? undefined : safeJson(text);
      log("←", `応答 ${response.status}`, parsed ?? text);
      if (response.ok) applyResponse(token, parsed);
    } catch (error) {
      log("←", `送信に失敗しました: ${String(error)}`, undefined);
    }
    notify();
  };

  // ---------------------------------------------------------------- UI からの操作

  const handleAction = async (action: SimAction): Promise<void> => {
    switch (action.kind) {
      case "command": {
        const command = commands.find((item) => item.name === action.name);
        if (command === undefined) return;
        const { token, body } = interactionBase(2, {
          userId: action.userId,
          channelId: action.channelId,
          kind: "command",
          commandName: command.name,
          sourceMessageId: undefined,
        });
        await send(
          token,
          { ...body, data: { id: command.id, name: command.name, type: 1 } },
          `/${command.name}`,
        );
        return;
      }
      case "component": {
        const message = messages.find((item) => item.id === action.messageId);
        if (message === undefined) return;
        const { token, body } = interactionBase(3, {
          userId: action.userId,
          channelId: message.channelId,
          kind: "component",
          commandName: undefined,
          sourceMessageId: message.id,
        });
        const values = action.values ?? [];
        const data =
          action.componentType === 2
            ? { custom_id: action.customId, component_type: 2 }
            : {
                custom_id: action.customId,
                component_type: action.componentType,
                values,
                resolved: resolvedFor(action.componentType, values),
              };
        await send(
          token,
          { ...body, message: apiMessage(message), data },
          `component ${action.customId}`,
        );
        return;
      }
      case "modal-submit": {
        const modal = modals[action.userId];
        if (modal === undefined) return;
        const { [action.userId]: _, ...rest } = modals;
        modals = rest;
        const source = messages.find((item) => item.id === modal.sourceMessageId);
        const { token, body } = interactionBase(5, {
          userId: action.userId,
          channelId: source?.channelId ?? CHANNELS[0]?.id ?? "",
          kind: "modal",
          commandName: undefined,
          sourceMessageId: source?.id,
        });
        const { components, resolved } = submittedComponents(modal, action.values);
        await send(
          token,
          {
            ...body,
            ...(source === undefined ? {} : { message: apiMessage(source) }),
            data: { custom_id: modal.customId, components, resolved },
          },
          `modal ${modal.title}`,
        );
        return;
      }
      case "modal-close": {
        const { [action.userId]: _, ...rest } = modals;
        modals = rest;
        notify();
        return;
      }
      case "reset":
        messages = [];
        modals = {};
        logs = [];
        tokens.clear();
        notify();
        return;
    }
  };

  /**
   * modal の入力欄に値を入れた、submit の JSON を作る。
   */
  const submittedComponents = (
    modal: SimModal,
    values: Readonly<Record<string, SimModalValue>>,
  ) => {
    const selected: string[] = [];
    let resolvedType = 0;
    const components = modal.components.flatMap((row) => {
      if (!isRecord(row) || row.type !== 18 || !isRecord(row.component)) return [];
      const component = row.component;
      const customId = typeof component.custom_id === "string" ? component.custom_id : "";
      const value = values[customId];
      const list = Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
      const type = typeof component.type === "number" ? component.type : 0;
      if (type === 5 || type === 6 || type === 7 || type === 8) {
        selected.push(...list);
        resolvedType = type;
      }
      const submitted =
        type === 4
          ? { type, custom_id: customId, value: typeof value === "string" ? value : "" }
          : type === 21
            ? { type, custom_id: customId, value: typeof value === "string" ? value : null }
            : type === 23
              ? { type, custom_id: customId, value: value === true }
              : { type, custom_id: customId, values: list };
      return [{ type: 18, component: submitted }];
    });
    return {
      components,
      resolved: resolvedType === 0 ? undefined : resolvedFor(resolvedType, selected),
    };
  };

  // ---------------------------------------------------------------- Bot からの Discord API

  const handleDiscordApi = (
    method: string,
    path: string,
    body: unknown,
  ): ApiResponse | undefined => {
    const commandsPath = /^\/applications\/[^/]+(?:\/guilds\/[^/]+)?\/commands$/.exec(path);
    if (commandsPath !== null) {
      if (method === "PUT" && Array.isArray(body)) {
        commands = body.filter(isRecord).map((command) => ({
          id: newId(),
          name: typeof command.name === "string" ? command.name : "",
          description: typeof command.description === "string" ? command.description : "",
        }));
        log("←", `コマンドを登録しました（${commands.length} 件）`, body);
        notify();
        return { status: 200, body: commands };
      }
      if (method === "GET") return { status: 200, body: commands };
    }

    const webhook = /^\/webhooks\/[^/]+\/([^/]+)(\/messages\/@original)?$/.exec(path);
    if (webhook !== null) {
      const context = tokens.get(webhook[1] ?? "");
      if (context === undefined)
        return { status: 404, body: { message: "Unknown Webhook", code: 10015 } };
      const data = isRecord(body) ? body : {};
      if (webhook[2] !== undefined && method === "PATCH") {
        log("←", "元のメッセージを編集", body);
        if (
          context.originalMessageId === undefined ||
          !editMessage(context.originalMessageId, data)
        ) {
          return { status: 404, body: { message: "Unknown Message", code: 10008 } };
        }
        notify();
        return { status: 200, body: data };
      }
      if (webhook[2] !== undefined && method === "DELETE") {
        messages = messages.filter((message) => message.id !== context.originalMessageId);
        notify();
        return { status: 204, body: undefined };
      }
      if (webhook[2] === undefined && method === "POST") {
        log("←", "追加のメッセージ", body);
        addMessage({ ...context, kind: "component" }, data, "ok");
        notify();
        return { status: 200, body: data };
      }
    }

    const callback = /^\/interactions\/[^/]+\/([^/]+)\/callback$/.exec(path);
    if (callback !== null && method === "POST") {
      log("←", "callback で応答", body);
      applyResponse(callback[1] ?? "", body);
      notify();
      return { status: 204, body: undefined };
    }
    return undefined;
  };

  return {
    getState,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    handleAction,
    handleDiscordApi,
  };
};

/**
 * JSON として読めれば読み、読めなければ undefined を返す。
 */
const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
