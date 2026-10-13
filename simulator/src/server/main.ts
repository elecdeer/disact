import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { SimAction } from "../shared/types.ts";
import { loadKeys } from "./keys.ts";
import { createSimulator } from "./simulator.ts";

const port = Number(process.env.PORT ?? 4567);
const botUrl = process.env.BOT_URL ?? "http://localhost:8787/";
const keyPath = process.env.KEY_PATH ?? ".disact-simulator/key.pem";
const production = process.env.NODE_ENV === "production";
const root = fileURLToPath(new URL("../..", import.meta.url));

const keys = await loadKeys(keyPath);
const simulator = createSimulator({ botUrl, ...keys });

/**
 * リクエストボディを読む。JSON として読めなければ undefined。
 */
const readJson = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  const text = Buffer.concat(chunks).toString("utf8");
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * JSON で応答する。
 */
const sendJson = (response: ServerResponse, status: number, body: unknown): void => {
  if (body === undefined) {
    response.writeHead(status).end();
    return;
  }
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
};

/**
 * UI の更新を SSE で送り続ける。
 */
const streamEvents = (request: IncomingMessage, response: ServerResponse): void => {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const send = (state: unknown) => response.write(`data: ${JSON.stringify(state)}\n\n`);
  send(simulator.getState());
  const unsubscribe = simulator.subscribe(send);
  request.on("close", unsubscribe);
};

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
};

/**
 * ビルド済みの UI を配信する。見つからないパスには index.html を返す。
 */
const serveStatic = async (path: string, response: ServerResponse): Promise<void> => {
  const base = join(root, "dist/ui");
  const file = normalize(join(base, path === "/" ? "index.html" : path));
  const target = file.startsWith(base) ? file : join(base, "index.html");
  try {
    const body = await readFile(target);
    response
      .writeHead(200, { "content-type": MIME_TYPES[extname(target)] ?? "application/octet-stream" })
      .end(body);
  } catch {
    response
      .writeHead(200, { "content-type": MIME_TYPES[".html"] })
      .end(await readFile(join(base, "index.html")));
  }
};

// 開発時は Vite をミドルウェアとして使い、UI の変更をすぐ反映する
const vite = production
  ? undefined
  : await (
      await import("vite")
    ).createServer({
      configFile: join(root, "vite.config.ts"),
      server: { middlewareMode: true },
      appType: "spa",
    });

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  const handle = async (): Promise<void> => {
    if (url.pathname.startsWith("/api/v10/")) {
      const body = await readJson(request);
      const result = simulator.handleDiscordApi(
        request.method ?? "GET",
        url.pathname.slice("/api/v10".length),
        body,
      );
      sendJson(
        response,
        result?.status ?? 404,
        result?.body ?? { message: "404: Not Found", code: 0 },
      );
      return;
    }
    if (url.pathname === "/sim/state") {
      sendJson(response, 200, simulator.getState());
      return;
    }
    if (url.pathname === "/sim/events") {
      streamEvents(request, response);
      return;
    }
    if (url.pathname === "/sim/action" && request.method === "POST") {
      // UI から送られた操作。形は UI のコードと共有している型で決まる
      const action = (await readJson(request)) as SimAction;
      sendJson(response, 202, { accepted: true });
      await simulator.handleAction(action);
      return;
    }
    if (vite !== undefined) {
      vite.middlewares(request, response);
      return;
    }
    await serveStatic(url.pathname, response);
  };
  handle().catch((error: unknown) => {
    console.error(error);
    if (!response.headersSent) sendJson(response, 500, { message: String(error) });
  });
});

server.listen(port, () => {
  console.log(`disact シミュレータ: http://localhost:${port}`);
  console.log("");
  console.log("Bot には次の環境変数を設定してください:");
  console.log(`  DISCORD_PUBLIC_KEY=${keys.publicKeyHex}`);
  console.log(`  DISCORD_API_BASE_URL=http://localhost:${port}/api/v10`);
  console.log("");
  console.log(`interaction の送り先: ${botUrl}（BOT_URL で変更できます）`);
});
