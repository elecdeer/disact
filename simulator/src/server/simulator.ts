import { type KeyObject, sign } from "node:crypto";
import type {
  SimAction,
  SimAttachment,
  SimChannel,
  SimCommand,
  SimDelayRange,
  SimLatency,
  SimInteraction,
  SimLogEntry,
  SimMessage,
  SimModal,
  SimModalValue,
  SimRole,
  SimState,
  SimUser,
} from "../shared/types.ts";
import type { UploadedFile } from "./api-body.ts";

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
const FLAG_IS_COMPONENTS_V2 = 1 << 15;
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
  /** Bot の応答を待つ時間。Discord と同じく、既定は 3 秒 */
  readonly responseTimeoutMs?: number;
  /** 前回の起動時に登録されていたコマンド */
  readonly initialCommands?: readonly SimCommand[];
  /** Bot がコマンドを登録し直したときに呼ばれる。再起動しても残すために保存する */
  readonly onCommandsChange?: (commands: readonly SimCommand[]) => void;
  /** 前回の起動時の遅延の設定。省略時は遅延なし */
  readonly initialLatency?: SimLatency;
  /** 遅延の設定が変わったときに呼ばれる */
  readonly onLatencyChange?: (latency: SimLatency) => void;
  /** 待つ処理と乱数。テストで差し替える */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
}

/** 遅延なし */
export const NO_LATENCY: SimLatency = {
  interaction: { min: 0, max: 0 },
  api: { min: 0, max: 0 },
};

/**
 * 範囲からランダムに遅延を選ぶ。
 */
export const pickDelay = (range: SimDelayRange, random: () => number): number =>
  Math.round(range.min + (range.max - range.min) * random());

export interface Simulator {
  readonly getState: () => SimState;
  /** 状態が変わったときに呼ばれる。戻り値で登録を解除する */
  readonly subscribe: (listener: (state: SimState) => void) => () => void;
  /** UI からの操作を処理する */
  readonly handleAction: (action: SimAction) => Promise<void>;
  /**
   * Bot からの Discord API の呼び出しを処理する。対応していないものは undefined。
   * 遅延が 0 なら、呼んだ時点で状態に反映する
   */
  readonly handleDiscordApi: (
    method: string,
    path: string,
    body: unknown,
    files?: readonly UploadedFile[],
  ) => Promise<ApiResponse | undefined>;
  /** 添付ファイルの中身を取得する。無ければ undefined */
  readonly getAttachment: (
    id: string,
  ) => { readonly contentType: string; readonly data: Uint8Array } | undefined;
}

/** 添付ファイルを配信するパス */
export const ATTACHMENT_PREFIX = "/attachments";

/**
 * 値がオブジェクトか判定する。
 */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * components の中の `attachment://<ファイル名>` を、添付ファイルの URL に置き換える。
 * 本物の Discord も、送られた参照を CDN の URL に置き換えて保存し、メディアに attachment_id を付ける。
 */
const resolveAttachmentUrls = (value: unknown, attachments: readonly SimAttachment[]): unknown => {
  if (Array.isArray(value)) return value.map((item) => resolveAttachmentUrls(item, attachments));
  if (!isRecord(value)) return value;
  const resolved = Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, resolveAttachmentUrls(child, attachments)]),
  );
  const { url } = resolved;
  if (typeof url !== "string" || !url.startsWith("attachment://")) return resolved;
  const name = url.slice("attachment://".length);
  const attachment = attachments.find((item) => item.filename === name);
  return attachment === undefined
    ? resolved
    : { ...resolved, url: attachment.url, attachment_id: attachment.id };
};

/**
 * components から参照している添付ファイル（メディアの attachment_id）の id を集める。
 */
const referencedAttachmentIds = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(referencedAttachmentIds);
  if (!isRecord(value)) return [];
  const own = typeof value.attachment_id === "string" ? [value.attachment_id] : [];
  return [...own, ...Object.values(value).flatMap(referencedAttachmentIds)];
};

/**
 * 保存する添付ファイルを決める。本物の Discord と同じく、Components V2 のメッセージでは
 * 部品から参照していない添付を保存しない（attachments にも入らず、表示もされない）。
 */
const storedAttachments = (
  flags: number,
  components: readonly unknown[],
  attachments: readonly SimAttachment[],
): readonly SimAttachment[] => {
  if ((flags & FLAG_IS_COMPONENTS_V2) === 0) return attachments;
  const referenced = new Set(referencedAttachmentIds(components));
  return attachments.filter((attachment) => referenced.has(attachment.id));
};

/**
 * シミュレータを作る。
 */
export const createSimulator = (options: SimulatorOptions): Simulator => {
  const fetchImpl = options.fetch ?? fetch;
  const responseTimeoutMs = options.responseTimeoutMs ?? 3000;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  let latency = options.initialLatency ?? NO_LATENCY;
  // 保存してあったコマンドの ID と重ならないよう、それより大きい ID から振る
  let nextId = (options.initialCommands ?? []).reduce(
    (max, command) =>
      /^\d+$/.test(command.id) && BigInt(command.id) > max ? BigInt(command.id) : max,
    1_000_000_000_000_000_000n,
  );
  let logId = 0;
  const newId = (): string => {
    nextId += 1n;
    return nextId.toString();
  };

  let commands: readonly SimCommand[] = options.initialCommands ?? [];
  let messages: SimMessage[] = [];
  let modals: Record<string, SimModal> = {};
  let logs: SimLogEntry[] = [];
  let interactions: Record<string, SimInteraction> = {};
  const tokens = new Map<string, TokenContext>();
  // 添付ファイルの中身は UI に送る状態に入れず、ID で配信する。開発用なので消さない
  const uploads = new Map<string, { contentType: string; data: Uint8Array }>();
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
    interactions,
    latency,
  });

  const notify = (): void => {
    const state = getState();
    for (const listener of listeners) listener(state);
  };

  const log = (
    direction: SimLogEntry["direction"],
    summary: string,
    payload: unknown,
    details: Partial<
      Pick<SimLogEntry, "interactionId" | "status" | "durationMs" | "error" | "delayMs">
    > = {},
  ): void => {
    logId += 1;
    const status = details.status;
    logs = [
      ...logs,
      {
        id: logId,
        time: Date.now(),
        direction,
        summary,
        payload,
        interactionId: details.interactionId,
        status,
        durationMs: details.durationMs,
        delayMs: details.delayMs ?? 0,
        error: details.error ?? (status !== undefined && status >= 400),
      },
    ].slice(-MAX_LOGS);
    pruneInteractions();
  };

  /**
   * ログから消えた interaction の記録を消す。
   */
  const pruneInteractions = (): void => {
    const alive = new Set(logs.map((entry) => entry.interactionId));
    // 応答を待っているものは、まだログが無くても（配送の遅延の途中でも）残す
    interactions = Object.fromEntries(
      Object.entries(interactions).filter(
        ([id, interaction]) => interaction.pending || alive.has(id),
      ),
    );
  };

  /**
   * Bot の最初の応答が返った（か失敗した）ことを記録する。
   */
  const settle = (token: string): void => {
    const interaction = interactions[token];
    if (interaction !== undefined) {
      interactions = { ...interactions, [token]: { ...interaction, pending: false } };
    }
    pruneInteractions();
  };

  /**
   * interaction に関わったメッセージを記録する。
   */
  const relate = (token: string, messageId: string | undefined): void => {
    const interaction = interactions[token];
    if (interaction === undefined || messageId === undefined) return;
    if (interaction.messageIds.includes(messageId)) return;
    interactions = {
      ...interactions,
      [token]: { ...interaction, messageIds: [...interaction.messageIds, messageId] },
    };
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

  /**
   * Bot に返すメッセージの attachments。本物の Discord と同じく、Components V2 のメッセージでは
   * 添付を attachments に入れない（部品から参照している添付は部品の attachment_id にだけあり、
   * 参照していない添付は保存しない）。
   */
  const apiAttachments = (message: SimMessage) =>
    (message.flags & FLAG_IS_COMPONENTS_V2) === 0 ? message.attachments.map(apiAttachment) : [];

  const apiAttachment = (attachment: SimAttachment) => ({
    id: attachment.id,
    filename: attachment.filename,
    description: attachment.description,
    size: attachment.size,
    content_type: attachment.contentType,
    url: attachment.url,
    proxy_url: attachment.url,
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
    attachments: apiAttachments(message),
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
  const interactionBase = (
    type: number,
    context: Omit<TokenContext, "originalMessageId">,
    label: string,
    customId?: string,
  ) => {
    const token = `sim-${newId()}`;
    tokens.set(token, { ...context, originalMessageId: undefined });
    interactions = {
      ...interactions,
      [token]: {
        id: token,
        kind: context.kind,
        label,
        userId: context.userId,
        channelId: context.channelId,
        customId,
        pending: true,
        messageIds: context.sourceMessageId === undefined ? [] : [context.sourceMessageId],
      },
    };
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

  /**
   * メッセージの JSON の attachments から添付ファイルを決める。
   * 数値の id は files[n] で送られた新しいファイル、既存の添付の id はそのまま残すもの。
   * attachments が無ければ今の添付を保つ（Discord の編集と同じ）。
   */
  const resolveAttachments = (
    data: Record<string, unknown>,
    files: readonly UploadedFile[],
    current: readonly SimAttachment[],
  ): readonly SimAttachment[] => {
    if (!Array.isArray(data.attachments)) return current;
    return data.attachments.filter(isRecord).flatMap((entry): SimAttachment[] => {
      const kept = current.find((item) => item.id === entry.id);
      if (kept !== undefined) return [kept];
      const file = files.find((item) => item.index === Number(entry.id));
      if (file === undefined) return [];
      const id = newId();
      const filename = typeof entry.filename === "string" ? entry.filename : file.filename;
      uploads.set(id, { contentType: file.contentType, data: file.data });
      return [
        {
          id,
          filename,
          description: typeof entry.description === "string" ? entry.description : undefined,
          size: file.data.byteLength,
          contentType: file.contentType,
          url: `${ATTACHMENT_PREFIX}/${id}/${encodeURIComponent(filename)}`,
        },
      ];
    });
  };

  const addMessage = (
    context: TokenContext,
    data: Record<string, unknown>,
    status: SimMessage["status"],
    files: readonly UploadedFile[] = [],
  ): SimMessage => {
    const flags = typeof data.flags === "number" ? data.flags : 0;
    const attachments = resolveAttachments(data, files, []);
    const components = Array.isArray(data.components)
      ? data.components.map((component) => resolveAttachmentUrls(component, attachments))
      : [];
    const message: SimMessage = {
      id: newId(),
      channelId: context.channelId,
      createdAt: Date.now(),
      status,
      flags,
      content: typeof data.content === "string" ? data.content : undefined,
      components,
      attachments: storedAttachments(flags, components, attachments),
      ephemeralTo: (flags & FLAG_EPHEMERAL) !== 0 ? context.userId : undefined,
      failures: {},
      editedAt: undefined,
      dismissed: false,
      interaction:
        context.kind === "command" && context.commandName !== undefined
          ? { userId: context.userId, commandName: context.commandName }
          : undefined,
    };
    messages = [...messages, message];
    return message;
  };

  const editMessage = (
    id: string,
    data: Record<string, unknown>,
    files: readonly UploadedFile[] = [],
  ): boolean => {
    let found = false;
    messages = messages.map((message) => {
      if (message.id !== id) return message;
      found = true;
      const attachments = resolveAttachments(data, files, message.attachments);
      // ephemeral などのフラグは編集で変えられないので、元のフラグを保つ
      const flags =
        typeof data.flags === "number"
          ? (message.flags & FLAG_EPHEMERAL) | data.flags
          : message.flags;
      const components = Array.isArray(data.components)
        ? data.components.map((component) => resolveAttachmentUrls(component, attachments))
        : message.components;
      return {
        ...message,
        status: "ok",
        // defer した応答（考え中…）を埋めるのは、Discord でも編集として表示しない
        editedAt: message.status === "thinking" ? message.editedAt : Date.now(),
        flags,
        content: typeof data.content === "string" ? data.content : message.content,
        components,
        attachments: storedAttachments(flags, components, attachments),
      };
    });
    return found;
  };

  /**
   * interaction への応答（HTTP のレスポンスか callback）を反映する。
   */
  const applyResponse = (
    token: string,
    response: unknown,
    files: readonly UploadedFile[] = [],
  ): void => {
    const context = tokens.get(token);
    if (context === undefined || !isRecord(response) || typeof response.type !== "number") return;
    const data = isRecord(response.data) ? response.data : {};
    switch (response.type) {
      case 4:
        context.originalMessageId = addMessage(context, data, "ok", files).id;
        break;
      case 5:
        context.originalMessageId = addMessage(context, data, "thinking").id;
        break;
      case 6:
        context.originalMessageId = context.sourceMessageId;
        break;
      case 7:
        context.originalMessageId = context.sourceMessageId;
        if (context.sourceMessageId !== undefined) {
          editMessage(context.sourceMessageId, data, files);
        }
        break;
      case 9:
        modals = {
          ...modals,
          [context.userId]: {
            customId: typeof data.custom_id === "string" ? data.custom_id : "",
            title: typeof data.title === "string" ? data.title : "",
            components: Array.isArray(data.components) ? data.components : [],
            sourceMessageId: context.sourceMessageId,
            submitting: false,
          },
        };
        break;
    }
    relate(token, context.originalMessageId);
  };

  /**
   * Bot が interaction に応答しなかったことを、操作したユーザーに見せる。
   * 本物の Discord と同じく、部品の操作ならそのメッセージに、コマンドなら本人にだけ見えるメッセージで知らせる。
   */
  const reportFailure = (token: string, reason: string): void => {
    const context = tokens.get(token);
    if (context === undefined) return;
    const sourceId = context.sourceMessageId;
    if (sourceId !== undefined && messages.some((message) => message.id === sourceId)) {
      messages = messages.map((message) =>
        message.id === sourceId
          ? { ...message, failures: { ...message.failures, [context.userId]: reason } }
          : message,
      );
      return;
    }
    const message = addMessage(context, { flags: FLAG_EPHEMERAL }, "failed");
    relate(token, message.id);
    messages = messages.map((item) =>
      item.id === message.id ? { ...item, failures: { [context.userId]: reason } } : item,
    );
  };

  /**
   * 操作が成功したら、そのユーザーに見せていた失敗の表示を消す。
   */
  const clearFailure = (token: string): void => {
    const context = tokens.get(token);
    const sourceId = context?.sourceMessageId;
    if (context === undefined || sourceId === undefined) return;
    messages = messages.map((message) => {
      if (message.id !== sourceId || !(context.userId in message.failures)) return message;
      const { [context.userId]: _, ...failures } = message.failures;
      return { ...message, failures };
    });
  };

  /**
   * 署名をつけて interaction を Bot に送り、応答を反映する。
   */
  const send = async (token: string, interaction: Record<string, unknown>, summary: string) => {
    const body = JSON.stringify(interaction);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = sign(null, Buffer.from(timestamp + body), options.privateKey).toString("hex");
    // 応答を待っている表示を、配送の遅延の間から出す
    notify();
    // 本物の Discord でも、操作してから Bot に届くまでに時間がかかる
    const delay = pickDelay(latency.interaction, random);
    if (delay > 0) await sleep(delay);
    log("→", summary, interaction, { interactionId: token, delayMs: delay });
    notify();
    const startedAt = performance.now();
    try {
      const response = await fetchImpl(options.botUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature-ed25519": signature,
          "x-signature-timestamp": timestamp,
        },
        body,
        signal: AbortSignal.timeout(responseTimeoutMs),
      });
      const text = await response.text();
      const parsed: unknown = text === "" ? undefined : safeJson(text);
      log("←", `応答 ${response.status}`, parsed ?? text, {
        interactionId: token,
        status: response.status,
        durationMs: Math.round(performance.now() - startedAt),
      });
      if (response.ok) {
        clearFailure(token);
        applyResponse(token, parsed);
      } else {
        reportFailure(token, `Bot が ${response.status} を返しました: ${text.slice(0, 200)}`);
      }
    } catch (error) {
      const reason =
        error instanceof DOMException && error.name === "TimeoutError"
          ? `Bot が ${responseTimeoutMs / 1000} 秒以内に応答しませんでした`
          : `Bot に送信できませんでした: ${String(error)}`;
      log("←", reason, undefined, {
        interactionId: token,
        durationMs: Math.round(performance.now() - startedAt),
        error: true,
      });
      reportFailure(token, reason);
    }
    settle(token);
    notify();
  };

  // ---------------------------------------------------------------- UI からの操作

  const handleAction = async (action: SimAction): Promise<void> => {
    switch (action.kind) {
      case "command": {
        const command = commands.find((item) => item.name === action.name);
        if (command === undefined) return;
        const label = `/${command.name}`;
        const { token, body } = interactionBase(
          2,
          {
            userId: action.userId,
            channelId: action.channelId,
            kind: "command",
            commandName: command.name,
            sourceMessageId: undefined,
          },
          label,
        );
        await send(
          token,
          { ...body, data: { id: command.id, name: command.name, type: 1 } },
          label,
        );
        return;
      }
      case "component": {
        const message = messages.find((item) => item.id === action.messageId);
        if (message === undefined) return;
        const label = componentLabel(message.components, action.customId);
        const { token, body } = interactionBase(
          3,
          {
            userId: action.userId,
            channelId: message.channelId,
            kind: "component",
            commandName: undefined,
            sourceMessageId: message.id,
          },
          label,
          action.customId,
        );
        const values = action.values ?? [];
        const data =
          action.componentType === 2 || action.componentType === 26
            ? { custom_id: action.customId, component_type: action.componentType }
            : {
                custom_id: action.customId,
                component_type: action.componentType,
                values,
                resolved: resolvedFor(action.componentType, values),
              };
        await send(token, { ...body, message: apiMessage(message), data }, label);
        return;
      }
      case "modal-submit": {
        const modal = modals[action.userId];
        if (modal === undefined) return;
        // Discord と同じく、Bot の応答が返るまで modal を開いたままにする
        modals = { ...modals, [action.userId]: { ...modal, submitting: true } };
        notify();
        const source = messages.find((item) => item.id === modal.sourceMessageId);
        const label = `modal「${modal.title}」を送信`;
        const { token, body } = interactionBase(
          5,
          {
            userId: action.userId,
            channelId: source?.channelId ?? CHANNELS[0]?.id ?? "",
            kind: "modal",
            commandName: undefined,
            sourceMessageId: source?.id,
          },
          label,
        );
        const { components, resolved } = submittedComponents(modal, action.values);
        await send(
          token,
          {
            ...body,
            ...(source === undefined ? {} : { message: apiMessage(source) }),
            data: { custom_id: modal.customId, components, resolved },
          },
          label,
        );
        if (modals[action.userId]?.submitting === true) {
          const { [action.userId]: _, ...rest } = modals;
          modals = rest;
          notify();
        }
        return;
      }
      case "modal-close": {
        const { [action.userId]: _, ...rest } = modals;
        modals = rest;
        notify();
        return;
      }
      case "set-latency":
        latency = action.latency;
        options.onLatencyChange?.(latency);
        notify();
        return;
      case "dismiss":
        // 閉じられるのは、本人にだけ見えるメッセージを、その本人が閉じるときだけ
        messages = messages.map((message) =>
          message.id === action.messageId && message.ephemeralTo === action.userId
            ? { ...message, dismissed: true }
            : message,
        );
        notify();
        return;
      case "clear-logs":
        logs = [];
        pruneInteractions();
        notify();
        return;
      case "reset":
        messages = [];
        modals = {};
        logs = [];
        interactions = {};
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
              : type === 28
                ? { type, custom_id: customId, value: typeof value === "number" ? value : null }
                : { type, custom_id: customId, values: list };
      return [{ type: 18, component: submitted }];
    });
    return {
      components,
      resolved: resolvedType === 0 ? undefined : resolvedFor(resolvedType, selected),
    };
  };

  // ---------------------------------------------------------------- Bot からの Discord API

  /** Discord API の呼び出しを処理した結果と、ログに残す内容 */
  interface ApiResult {
    readonly response: ApiResponse;
    readonly summary: string;
    readonly interactionId?: string;
  }

  const unknownWebhook: ApiResponse = {
    status: 404,
    body: { message: "Unknown Webhook", code: 10015 },
  };

  /**
   * Bot からの Discord API の呼び出しを処理する。対応していないものは undefined。
   */
  const routeDiscordApi = (
    method: string,
    path: string,
    body: unknown,
    files: readonly UploadedFile[],
  ): ApiResult | undefined => {
    const commandsPath = /^\/applications\/[^/]+(?:\/guilds\/[^/]+)?\/commands$/.exec(path);
    if (commandsPath !== null) {
      if (method === "PUT" && Array.isArray(body)) {
        commands = body.filter(isRecord).map((command) => ({
          id: newId(),
          name: typeof command.name === "string" ? command.name : "",
          description: typeof command.description === "string" ? command.description : "",
        }));
        options.onCommandsChange?.(commands);
        return {
          response: { status: 200, body: commands },
          summary: `コマンドを登録しました（${commands.length} 件）`,
        };
      }
      if (method === "GET") {
        return { response: { status: 200, body: commands }, summary: "コマンドの一覧を取得" };
      }
    }

    const webhook = /^\/webhooks\/[^/]+\/([^/]+)(\/messages\/@original)?$/.exec(path);
    if (webhook !== null) {
      const token = webhook[1] ?? "";
      const context = tokens.get(token);
      const original = webhook[2] !== undefined;
      const data = isRecord(body) ? body : {};
      if (original && method === "PATCH") {
        const edited =
          context?.originalMessageId !== undefined &&
          editMessage(context.originalMessageId, data, files);
        const message = messages.find((candidate) => candidate.id === context?.originalMessageId);
        return {
          response:
            context === undefined
              ? unknownWebhook
              : edited && message !== undefined
                ? // Discord と同じく編集後のメッセージを返す（Bot が添付の id を reuse で使えるように）
                  { status: 200, body: apiMessage(message) }
                : { status: 404, body: { message: "Unknown Message", code: 10008 } },
          summary: "元のメッセージを編集",
          interactionId: token,
        };
      }
      if (original && method === "GET") {
        const message =
          context === undefined
            ? undefined
            : messages.find((candidate) => candidate.id === context.originalMessageId);
        return {
          response:
            context === undefined
              ? unknownWebhook
              : message === undefined
                ? { status: 404, body: { message: "Unknown Message", code: 10008 } }
                : {
                    status: 200,
                    body: {
                      id: message.id,
                      channel_id: message.channelId,
                      flags: message.flags,
                      content: message.content ?? "",
                      components: message.components,
                      attachments: apiAttachments(message),
                    },
                  },
          summary: "元のメッセージを取得",
          interactionId: token,
        };
      }
      if (original && method === "DELETE") {
        if (context !== undefined) {
          messages = messages.filter((message) => message.id !== context.originalMessageId);
        }
        return {
          response: context === undefined ? unknownWebhook : { status: 204, body: undefined },
          summary: "元のメッセージを削除",
          interactionId: token,
        };
      }
      if (!original && method === "POST") {
        if (context === undefined) {
          return { response: unknownWebhook, summary: "追加のメッセージ", interactionId: token };
        }
        const message = addMessage({ ...context, kind: "component" }, data, "ok", files);
        relate(token, message.id);
        return {
          response: { status: 200, body: apiMessage(message) },
          summary: "追加のメッセージ",
          interactionId: token,
        };
      }
    }

    const callback = /^\/interactions\/[^/]+\/([^/]+)\/callback$/.exec(path);
    if (callback !== null && method === "POST") {
      const token = callback[1] ?? "";
      applyResponse(token, body, files);
      return {
        response: { status: 204, body: undefined },
        summary: "callback で応答",
        interactionId: token,
      };
    }
    return undefined;
  };

  const handleDiscordApi = async (
    method: string,
    path: string,
    body: unknown,
    files: readonly UploadedFile[] = [],
  ): Promise<ApiResponse | undefined> => {
    // 遅延が 0 なら await しないので、呼び出した時点で状態に反映される
    const delay = pickDelay(latency.api, random);
    if (delay > 0) await sleep(delay);
    const result = routeDiscordApi(method, path, body, files);
    // 未対応の API も、Bot の不具合に気づけるようログに残す
    log("←", result?.summary ?? `未対応の API: ${method} ${path}`, body, {
      interactionId:
        result?.interactionId !== undefined && result.interactionId in interactions
          ? result.interactionId
          : undefined,
      status: result?.response.status ?? 404,
      delayMs: delay,
    });
    notify();
    return result?.response;
  };

  return {
    getState,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    handleAction,
    handleDiscordApi,
    getAttachment: (id) => uploads.get(id),
  };
};

/**
 * custom_id が一致する部品を探し、ログに出す名前（ボタンのラベルなど）を作る。
 */
export const componentLabel = (components: readonly unknown[], customId: string): string => {
  const stack: unknown[] = [...components];
  while (stack.length > 0) {
    const item = stack.pop();
    if (Array.isArray(item)) {
      stack.push(...item);
    } else if (isRecord(item)) {
      if (item.custom_id === customId) {
        const name =
          typeof item.label === "string"
            ? item.label
            : typeof item.placeholder === "string"
              ? item.placeholder
              : undefined;
        const kind =
          item.type === 2 ? "ボタン" : item.type === 26 ? "メニューの項目" : "セレクトメニュー";
        return name === undefined ? kind : `${kind}「${name}」`;
      }
      stack.push(...Object.values(item));
    }
  }
  return "部品の操作";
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
