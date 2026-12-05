import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { RPCHandler } from "@orpc/server/node";
import type { Connect, HttpServer, Logger, Plugin } from "vite-plus";
import { loadCommands, loadLatency, saveJson } from "./settings-file.ts";
import { loadKeys, type SimulatorKeys } from "./keys.ts";
import { createRouter } from "./router.ts";
import { type ApiBody, parseApiBody } from "./api-body.ts";
import { ATTACHMENT_PREFIX, createSimulator } from "./simulator.ts";

export interface SimulatorPluginOptions {
  /** Bot の Interactions Endpoint URL */
  readonly botUrl: string;
  /** 署名用の鍵の保存先 */
  readonly keyPath: string;
}

/** ブラウザの UI が呼ぶ RPC のパス */
export const RPC_PREFIX = "/rpc";
const DISCORD_API_PREFIX = "/api/v10";

/**
 * リクエストボディを読む。添付ファイルのある multipart/form-data も読む。
 */
const readBody = async (request: IncomingMessage): Promise<ApiBody> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return parseApiBody(
    request.headers["content-type"] ?? null,
    new Uint8Array(Buffer.concat(chunks)),
  );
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
 * Discord API のモックと UI 向けの RPC を処理するミドルウェアを作る。
 */
const createMiddleware = async (options: SimulatorPluginOptions, keys: SimulatorKeys) => {
  // 登録されたコマンドと遅延の設定は鍵と同じ場所に保存し、Vite が再起動しても残るようにする
  const commandsPath = join(dirname(options.keyPath), "commands.json");
  const latencyPath = join(dirname(options.keyPath), "latency.json");
  const simulator = createSimulator({
    botUrl: options.botUrl,
    ...keys,
    initialCommands: await loadCommands(commandsPath),
    onCommandsChange: (commands) => {
      saveJson(commandsPath, commands).catch((error: unknown) => console.error(error));
    },
    initialLatency: await loadLatency(latencyPath),
    onLatencyChange: (latency) => {
      saveJson(latencyPath, latency).catch((error: unknown) => console.error(error));
    },
  });
  const rpc = new RPCHandler(createRouter(simulator));

  const handle = async (
    request: IncomingMessage,
    response: ServerResponse,
    next: () => void,
  ): Promise<void> => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith(`${DISCORD_API_PREFIX}/`)) {
      const body = await readBody(request);
      const result = await simulator.handleDiscordApi(
        request.method ?? "GET",
        url.pathname.slice(DISCORD_API_PREFIX.length),
        body.json,
        body.files,
      );
      sendJson(
        response,
        result?.status ?? 404,
        result?.body ?? { message: "404: Not Found", code: 0 },
      );
      return;
    }
    const attachmentId = new RegExp(`^${ATTACHMENT_PREFIX}/([^/]+)/`).exec(url.pathname)?.[1];
    if (attachmentId !== undefined) {
      const attachment = simulator.getAttachment(attachmentId);
      if (attachment === undefined) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "content-type": attachment.contentType }).end(attachment.data);
      return;
    }
    const { matched } = await rpc.handle(request, response, { prefix: RPC_PREFIX });
    if (!matched) next();
  };

  const middleware: Connect.NextHandleFunction = (request, response, next) => {
    handle(request, response, next).catch((error: unknown) => {
      console.error(error);
      if (!response.headersSent) sendJson(response, 500, { message: String(error) });
    });
  };
  return middleware;
};

/**
 * Bot に設定する環境変数を表示する。ポートが決まってから呼ぶ必要があるので、listen を待つ。
 */
const printSetup = (
  httpServer: HttpServer | null,
  logger: Logger,
  options: SimulatorPluginOptions,
  keys: SimulatorKeys,
): void => {
  httpServer?.once("listening", () => {
    const address = httpServer.address();
    const port = typeof address === "object" && address !== null ? address.port : undefined;
    logger.info(
      [
        "",
        "  Bot には次の環境変数を設定してください:",
        `    DISCORD_PUBLIC_KEY=${keys.publicKeyHex}`,
        `    DISCORD_API_BASE_URL=http://localhost:${port ?? "<port>"}${DISCORD_API_PREFIX}`,
        "",
        `  interaction の送り先: ${options.botUrl}（BOT_URL で変更できます）`,
        "",
      ].join("\n"),
    );
  });
};

/**
 * シミュレータのサーバーを Vite の開発サーバーとプレビューサーバーに組み込むプラグイン。
 * 別のサーバーを立てずに済むよう、Discord API のモックと RPC を Vite のミドルウェアとして動かす。
 */
export const disactSimulator = (options: SimulatorPluginOptions): Plugin => {
  return {
    name: "disact-simulator",
    // 返り値の関数ではなくここで登録すると、Vite の内部のミドルウェアより先に処理される
    configureServer: async (server) => {
      const keys = await loadKeys(options.keyPath);
      server.middlewares.use(await createMiddleware(options, keys));
      printSetup(server.httpServer, server.config.logger, options, keys);
    },
    configurePreviewServer: async (server) => {
      const keys = await loadKeys(options.keyPath);
      server.middlewares.use(await createMiddleware(options, keys));
      printSetup(server.httpServer, server.config.logger, options, keys);
    },
  };
};
