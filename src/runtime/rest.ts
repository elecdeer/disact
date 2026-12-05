import type { APIMessage } from "discord-api-types/v10";
import type { MessageFile } from "../core/components/message.ts";
import {
  type AttachmentTracker,
  applyReuse,
  createAttachmentTracker,
  encodeBody,
  type ExistingAttachment,
  type InteractionResponse,
  type MessageData,
  prepareUploads,
  splitFiles,
  splitResponseFiles,
} from "./message-body.ts";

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
  /**
   * 元のメッセージ（interaction への最初の応答）を編集する。
   * files があれば multipart/form-data で送り、以前の添付を置き換える。
   * reuse を指定したファイルは、元のメッセージに同じ名前の添付があればアップロードせずに残す
   */
  readonly editOriginal: (data: MessageData) => Promise<void>;
  /** 追加のメッセージを送る。files があれば multipart/form-data で送る */
  readonly followup: (data: MessageData) => Promise<void>;
  /** 元のメッセージ（interaction への最初の応答）を取得する */
  readonly getOriginal: () => Promise<APIMessage>;
}

/**
 * Discord API にリクエストを送る。429 のときは retry_after だけ待って再試行する。
 * files があれば body を payload_json に入れて multipart/form-data で送る。
 * 成功したときのレスポンスを返す。
 */
const request = async (
  options: DiscordRestOptions,
  method: string,
  path: string,
  body?: unknown,
  files: readonly MessageFile[] = [],
): Promise<Response> => {
  const fetchImpl = options.fetch ?? fetch;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  // 中身が関数のファイルは、再試行しても 1 回だけ呼ぶ
  const uploads = await prepareUploads(files);
  for (let attempt = 0; ; attempt++) {
    // GET には body を付けられない。FormData は送ると読み終わった扱いになりうるので、再試行のたびに作り直す
    const response = await fetchImpl(
      `${options.baseUrl ?? DEFAULT_BASE_URL}${path}`,
      body === undefined ? { method } : { method, ...encodeBody(body, uploads) },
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
 * Discord が返したメッセージの JSON から、添付ファイルの id とファイル名を読む。読めなければ undefined。
 */
const returnedAttachments = async (
  response: Response,
): Promise<ExistingAttachment[] | undefined> => {
  const text = await response.text();
  if (text === "") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || !("attachments" in parsed)) return undefined;
  const { attachments } = parsed;
  if (!Array.isArray(attachments)) return undefined;
  return attachments.flatMap((attachment: unknown) =>
    typeof attachment === "object" &&
    attachment !== null &&
    "id" in attachment &&
    "filename" in attachment &&
    typeof attachment.id === "string" &&
    typeof attachment.filename === "string"
      ? [{ id: attachment.id, filename: attachment.filename }]
      : [],
  );
};

/**
 * interaction token で操作する webhook を作る。
 * tracker には元のメッセージの添付を覚えておくものを渡す（最初の応答を別に送る場合に共有する）。
 * 省略時は、元のメッセージに添付が無いものとして始める
 */
export const createInteractionWebhook = (
  applicationId: string,
  token: string,
  options: DiscordRestOptions = {},
  tracker: AttachmentTracker = createAttachmentTracker(),
): InteractionWebhook => {
  const original = `/webhooks/${applicationId}/${token}/messages/@original`;
  return {
    editOriginal: async (data) => {
      const { data: json, files } = splitFiles(applyReuse(data, tracker.existing()));
      const response = await request(options, "PATCH", original, json, files);
      // 編集した後のメッセージが返るので、新しくアップロードした添付の id も覚えておく
      tracker.record(json.attachments, await returnedAttachments(response));
    },
    followup: async (data) => {
      const { data: json, files } = splitFiles(data);
      await request(options, "POST", `/webhooks/${applicationId}/${token}`, json, files);
    },
    getOriginal: async () => {
      const response = await request(options, "GET", original);
      // 成功したレスポンスは Discord が返したメッセージの JSON として扱う
      return (await response.json()) as APIMessage;
    },
  };
};

/**
 * interaction への応答を callback エンドポイントに送る。添付ファイルがあれば multipart/form-data で送る。
 * Gateway で interaction を受け取った場合と、HTTP Interactions で添付ファイルのある最初の応答を送る場合に使う
 * （HTTP レスポンスとして返せるのは JSON だけのため）。
 */
export const sendInteractionCallback = async (
  interaction: { readonly id: string; readonly token: string },
  response: InteractionResponse,
  options: DiscordRestOptions = {},
): Promise<void> => {
  const { response: json, files } = splitResponseFiles(response);
  await request(
    options,
    "POST",
    `/interactions/${interaction.id}/${interaction.token}/callback`,
    json,
    files,
  );
};
