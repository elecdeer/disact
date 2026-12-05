import type {
  APIInteractionResponse,
  APIInteractionResponseCallbackData,
  APIMessage,
} from "discord-api-types/v10";

const DEFAULT_BASE_URL = "https://discord.com/api/v10";
const DEFAULT_MAX_RETRIES = 3;

export interface DiscordRestOptions {
  /** 省略時はグローバルの fetch */
  readonly fetch?: typeof fetch;
  /** 省略時は https://discord.com/api/v10 */
  readonly baseUrl?: string;
  /** 429 のときに再試行する回数。省略時は 3 */
  readonly maxRetries?: number;
  /** 再試行までの待機。テストで差し替える */
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

/**
 * Discord API がエラーを返した。
 */
export class DiscordApiError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(method: string, path: string, status: number, body: string) {
    super(`Discord API ${method} ${path} が ${status} を返しました: ${body}`);
    this.name = "DiscordApiError";
    this.status = status;
    this.body = body;
  }
}

/** interaction token で操作できる webhook */
export interface InteractionWebhook {
  /** 元のメッセージ（interaction への最初の応答）を編集する */
  readonly editOriginal: (data: APIInteractionResponseCallbackData) => Promise<void>;
  /** 追加のメッセージを送る */
  readonly followup: (data: APIInteractionResponseCallbackData) => Promise<void>;
  /** 元のメッセージ（interaction への最初の応答）を取得する */
  readonly getOriginal: () => Promise<APIMessage>;
}

/**
 * Discord API にリクエストを送る。429 のときは retry_after だけ待って再試行する。
 * 成功したときのレスポンスを返す。
 */
const request = async (
  options: DiscordRestOptions,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> => {
  const fetchImpl = options.fetch ?? fetch;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  for (let attempt = 0; ; attempt++) {
    // GET には body を付けられない
    const response = await fetchImpl(
      `${options.baseUrl ?? DEFAULT_BASE_URL}${path}`,
      body === undefined
        ? { method }
        : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    );
    if (response.ok) return response;
    const text = await response.text();
    if (response.status === 429 && attempt < maxRetries) {
      await sleep(retryAfterMilliseconds(text, response.headers));
      continue;
    }
    throw new DiscordApiError(method, path, response.status, text);
  }
};

/**
 * 429 の応答から、再試行までに待つ時間を読み取る。
 */
const retryAfterMilliseconds = (body: string, headers: Headers): number => {
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "retry_after" in parsed &&
      typeof parsed.retry_after === "number"
    ) {
      return parsed.retry_after * 1000;
    }
  } catch {
    // ヘッダーの値を使う
  }
  const header = Number(headers.get("retry-after"));
  return Number.isFinite(header) ? header * 1000 : 1000;
};

/**
 * interaction token で操作する webhook を作る。
 */
export const createInteractionWebhook = (
  applicationId: string,
  token: string,
  options: DiscordRestOptions = {},
): InteractionWebhook => {
  const original = `/webhooks/${applicationId}/${token}/messages/@original`;
  return {
    editOriginal: async (data) => {
      await request(options, "PATCH", original, data);
    },
    followup: async (data) => {
      await request(options, "POST", `/webhooks/${applicationId}/${token}`, data);
    },
    getOriginal: async () => {
      const response = await request(options, "GET", original);
      // 成功したレスポンスは Discord が返したメッセージの JSON として扱う
      return (await response.json()) as APIMessage;
    },
  };
};

/**
 * interaction への応答を callback エンドポイントに送る。
 * Gateway で interaction を受け取った場合に使う（HTTP Interactions では HTTP レスポンスとして返す）。
 */
export const sendInteractionCallback = async (
  interaction: { readonly id: string; readonly token: string },
  response: APIInteractionResponse,
  options: DiscordRestOptions = {},
): Promise<void> => {
  await request(
    options,
    "POST",
    `/interactions/${interaction.id}/${interaction.token}/callback`,
    response,
  );
};
