import type { IncomingMessage, ServerResponse } from "node:http";
import type { InteractionHandler, RequestContext } from "../http/handler.ts";

export interface NodeListenerOptions {
  /** 応答の後も続く処理を登録する。createBackgroundTasks の waitUntil を渡すと、終了時に待てる */
  readonly waitUntil?: RequestContext["waitUntil"];
  /** handler の外で起きた例外を受け取る */
  readonly onError?: (error: unknown) => void;
}

/**
 * Web 標準の Request / Response を扱う handler を、node:http の listener に変換する。
 *
 * @example
 * const tasks = createBackgroundTasks();
 * createServer(toNodeListener(handler, { waitUntil: tasks.waitUntil })).listen(3000);
 */
export const toNodeListener =
  <Env>(handler: InteractionHandler<Env>, options: NodeListenerOptions = {}) =>
  (incoming: IncomingMessage, outgoing: ServerResponse): void => {
    const handle = async (): Promise<void> => {
      const request = await toRequest(incoming);
      const response = await handler(request, { waitUntil: options.waitUntil });
      outgoing.statusCode = response.status;
      response.headers.forEach((value, key) => outgoing.setHeader(key, value));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    };
    handle().catch((error: unknown) => {
      options.onError?.(error);
      if (!outgoing.headersSent) outgoing.statusCode = 500;
      outgoing.end();
    });
  };

/**
 * node:http のリクエストを Web 標準の Request に変換する。
 */
const toRequest = async (incoming: IncomingMessage): Promise<Request> => {
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(incoming.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(key, item);
  }
  const method = incoming.method ?? "GET";
  return new Request(
    new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? "localhost"}`),
    {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks),
    },
  );
};
