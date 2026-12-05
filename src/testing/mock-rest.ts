import type { APIInteractionResponseCallbackData } from "discord-api-types/v10";
import type { MessageFile } from "../core/components/message.ts";
import type { InteractionResponse, MessageData } from "../runtime/message-body.ts";
import { attachmentIdOf, attachmentSizeOf, resolveMessageFiles } from "./attachments.ts";

/** interaction token ごとの webhook の処理 */
export interface MockWebhookHandlers {
  /**
   * PATCH /webhooks/{application}/{token}/messages/@original。
   * multipart/form-data で送られた添付ファイルは files に入れて渡す。
   * attachments には、残すよう指定された既存の添付（id が文字列）だけを残す（resolveMessageFiles で今の添付と合わせる）
   */
  readonly editOriginal: (data: MessageData) => void;
  /** POST /webhooks/{application}/{token}。添付ファイルは files に入れて渡す */
  readonly followup: (data: MessageData) => void;
  /** GET /webhooks/{application}/{token}/messages/@original。今のメッセージを返す */
  readonly getOriginal: () => MessageData;
  /**
   * POST /interactions/{id}/{token}/callback。添付ファイルは data.files に入れて渡す。
   * 省略時は 404 を返す
   */
  readonly callback?: (response: InteractionResponse) => void;
}

/** Discord REST のモック。DisactOptions.rest.fetch に渡して使う */
export interface MockRest {
  readonly fetch: typeof fetch;
  /** interaction token に、webhook が呼ばれたときの処理を結びつける */
  readonly register: (token: string, handlers: MockWebhookHandlers) => void;
}

const WEBHOOK_PATH = /^\/api\/v10\/webhooks\/[^/]+\/([^/]+)(\/messages\/@original)?$/;
const CALLBACK_PATH = /^\/api\/v10\/interactions\/[^/]+\/([^/]+)\/callback$/;

/**
 * fetch に渡された URL を文字列にする。
 */
const urlOf = (input: string | URL | Request): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/**
 * 値が JSON のオブジェクトかどうかを判定する。
 */
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * 値がメッセージの JSON（オブジェクト）かどうかを判定する。
 */
const isCallbackData = (value: unknown): value is APIInteractionResponseCallbackData =>
  isObject(value);

/**
 * 値が interaction への応答の JSON かどうかを判定する。
 */
const isInteractionResponse = (value: unknown): value is InteractionResponse =>
  isObject(value) && typeof value.type === "number";

/**
 * リクエストの body を JSON として読む。multipart/form-data なら payload_json を読み、
 * files[n] を、attachments の id が n のものと組にして返す。読めなければ undefined を返す。
 */
const readBody = (
  body: RequestInit["body"],
): { readonly json: unknown; readonly files: ReadonlyMap<number, Blob> } | undefined => {
  if (typeof body === "string") return { json: JSON.parse(body), files: new Map() };
  if (!(body instanceof FormData)) return undefined;
  const payload = body.get("payload_json");
  if (typeof payload !== "string") return undefined;
  const files = new Map<number, Blob>();
  for (const [name, value] of body.entries()) {
    const index = /^files\[(\d+)\]$/.exec(name)?.[1];
    if (index !== undefined && value instanceof Blob) files.set(Number(index), value);
  }
  return { json: JSON.parse(payload), files };
};

/**
 * メッセージの JSON の attachments のうち、新しいファイル（id が数値）を受け取ったファイルと組にして files にする。
 * 既存の添付の id（文字列）は attachments に残す。
 */
const attachFiles = (
  data: APIInteractionResponseCallbackData,
  received: ReadonlyMap<number, Blob>,
): MessageData => {
  const { attachments } = data;
  if (attachments === undefined) return data;
  const files = attachments.flatMap((attachment): MessageFile[] => {
    if (typeof attachment.id !== "number") return [];
    const blob = received.get(attachment.id);
    if (blob === undefined) return [];
    const name =
      attachment.filename ?? (blob instanceof File ? blob.name : `file-${attachment.id}`);
    return [
      attachment.description === undefined
        ? { name, data: blob }
        : { name, data: blob, description: attachment.description },
    ];
  });
  return {
    ...data,
    attachments: attachments.filter((attachment) => typeof attachment.id === "string"),
    files,
  };
};

/**
 * 今のメッセージを、Discord が返す JSON の形にする。添付ファイルは attachments の情報にする。
 */
const toApiMessage = (data: MessageData): APIInteractionResponseCallbackData => {
  const { files, ...rest } = data;
  if (files === undefined) return rest;
  return {
    ...rest,
    attachments: files.map((file) => ({
      id: attachmentIdOf(file),
      filename: file.name,
      description: file.description,
      size: attachmentSizeOf(file),
    })),
  };
};

/**
 * interaction token で操作する webhook（元のメッセージの取得・編集と追加のメッセージ）と
 * interaction の callback を扱う、Discord REST のモックを作る。それ以外のリクエストには 404 を返す。
 * 添付ファイルのある multipart/form-data のリクエストも受け付ける。
 */
export const createMockRest = (): MockRest => {
  const handlers = new Map<string, MockWebhookHandlers>();

  const fetchMock = async (input: string | URL | Request, init?: RequestInit) => {
    const pathname = new URL(urlOf(input)).pathname;
    const method = init?.method ?? "GET";

    const callbackToken = CALLBACK_PATH.exec(pathname)?.[1];
    if (callbackToken !== undefined) {
      const callback = handlers.get(callbackToken)?.callback;
      if (callback === undefined) return new Response("Unknown Interaction", { status: 404 });
      if (method !== "POST") return new Response("Method Not Allowed", { status: 405 });
      const body = readBody(init?.body);
      if (body === undefined || !isInteractionResponse(body.json)) {
        return new Response("Invalid Form Body", { status: 400 });
      }
      const response = body.json;
      callback(
        (response.type === 4 || response.type === 7) && response.data !== undefined
          ? { type: response.type, data: attachFiles(response.data, body.files) }
          : response,
      );
      return new Response(null, { status: 204 });
    }

    const match = WEBHOOK_PATH.exec(pathname);
    const token = match?.[1];
    const handler = token === undefined ? undefined : handlers.get(token);
    if (handler === undefined) return new Response("Unknown Webhook", { status: 404 });

    const original = match?.[2] !== undefined;
    if (method === "GET") {
      return original
        ? Response.json(toApiMessage(handler.getOriginal()))
        : new Response("Method Not Allowed", { status: 405 });
    }
    const body = readBody(init?.body);
    if (body === undefined || !isCallbackData(body.json)) {
      return new Response("Invalid Form Body", { status: 400 });
    }
    const data = attachFiles(body.json, body.files);
    if (method === "PATCH" && original) {
      handler.editOriginal(data);
      // Discord と同じく編集後のメッセージを返す（新しい添付の id を reuse で使えるように）
      return Response.json(toApiMessage(handler.getOriginal()));
    }
    if (method === "POST" && !original) {
      handler.followup(data);
      const files = resolveMessageFiles(data, undefined);
      return Response.json(toApiMessage(files === undefined ? data : { ...data, files }));
    }
    return new Response("Method Not Allowed", { status: 405 });
  };

  return {
    fetch: fetchMock,
    register: (token, webhook) => {
      handlers.set(token, webhook);
    },
  };
};
