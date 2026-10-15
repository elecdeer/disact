import type { APIInteractionResponseCallbackData } from "discord-api-types/v10";

/** interaction token ごとの webhook の処理 */
export interface MockWebhookHandlers {
  /** PATCH /webhooks/{application}/{token}/messages/@original */
  readonly editOriginal: (data: APIInteractionResponseCallbackData) => void;
  /** POST /webhooks/{application}/{token} */
  readonly followup: (data: APIInteractionResponseCallbackData) => void;
  /** GET /webhooks/{application}/{token}/messages/@original。今のメッセージを返す */
  readonly getOriginal: () => APIInteractionResponseCallbackData;
}

/** Discord REST のモック。DisactOptions.rest.fetch に渡して使う */
export interface MockRest {
  readonly fetch: typeof fetch;
  /** interaction token に、webhook が呼ばれたときの処理を結びつける */
  readonly register: (token: string, handlers: MockWebhookHandlers) => void;
}

const WEBHOOK_PATH = /^\/api\/v10\/webhooks\/[^/]+\/([^/]+)(\/messages\/@original)?$/;

/**
 * fetch に渡された URL を文字列にする。
 */
const urlOf = (input: string | URL | Request): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/**
 * 値がメッセージの JSON（オブジェクト）かどうかを判定する。
 */
const isCallbackData = (value: unknown): value is APIInteractionResponseCallbackData =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * interaction token で操作する webhook（元のメッセージの取得・編集と追加のメッセージ）だけを扱う、
 * Discord REST のモックを作る。それ以外のリクエストには 404 を返す。
 */
export const createMockRest = (): MockRest => {
  const handlers = new Map<string, MockWebhookHandlers>();

  const fetchMock = async (input: string | URL | Request, init?: RequestInit) => {
    const match = WEBHOOK_PATH.exec(new URL(urlOf(input)).pathname);
    const token = match?.[1];
    const handler = token === undefined ? undefined : handlers.get(token);
    if (handler === undefined) return new Response("Unknown Webhook", { status: 404 });

    const original = match?.[2] !== undefined;
    if ((init?.method ?? "GET") === "GET") {
      return original
        ? Response.json(handler.getOriginal())
        : new Response("Method Not Allowed", { status: 405 });
    }
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    if (!isCallbackData(body)) return new Response("Invalid Form Body", { status: 400 });
    if (init?.method === "PATCH" && original) {
      handler.editOriginal(body);
      return Response.json(body);
    }
    if (init?.method === "POST" && !original) {
      handler.followup(body);
      return Response.json(body);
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
