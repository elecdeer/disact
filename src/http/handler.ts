import type { APIInteraction } from "discord-api-types/v10";
import { type Disact, disactSettings } from "../runtime/app.ts";
import {
  type InteractionResponse,
  responseFiles,
  splitResponseFiles,
} from "../runtime/message-body.ts";
import { sendInteractionCallback } from "../runtime/rest.ts";
import { createInteractionRouter, type InteractionRouterOptions } from "../runtime/router.ts";
import { importPublicKey, verifySignature } from "./verify.ts";

export type { CommandContext, CommandDefinition, CommandHandler } from "../runtime/router.ts";

export interface InteractionHandlerOptions<Env = unknown> extends InteractionRouterOptions {
  /**
   * Discord の Developer Portal に表示されるアプリケーションの公開鍵（16 進数）。
   * Workers の env などリクエストごとに渡される値から読むときは、それを受け取る関数を渡す。
   * 関数の引数には、handler の第 2 引数の env が渡される
   */
  readonly publicKey: string | ((env: Env) => string);
  readonly onError?: (error: unknown) => void;
}

/** リクエストごとの実行環境 */
export interface RequestContext<Env = unknown> {
  /** 応答の後も続く処理を登録する（Workers の ExecutionContext.waitUntil など） */
  readonly waitUntil?: (promise: Promise<unknown>) => void;
  /** publicKey に関数を渡したときに、その引数にする値（Workers の env など） */
  readonly env?: Env;
}

export type InteractionHandler<Env = unknown> = (
  request: Request,
  context?: RequestContext<Env>,
) => Promise<Response>;

/** 読み込んだ公開鍵。Workers でリクエストごとに handler を作っても、読み込みは 1 回で済むよう共有する */
const importedKeys = new Map<string, Promise<CryptoKey>>();

/**
 * 公開鍵を読み込む。同じ鍵は読み込んだものを使い回す。読み込みに失敗した鍵は覚えない。
 */
const publicKeyOf = (hex: string): Promise<CryptoKey> => {
  const cached = importedKeys.get(hex);
  if (cached !== undefined) return cached;
  const imported = importPublicKey(hex);
  importedKeys.set(hex, imported);
  imported.catch(() => importedKeys.delete(hex));
  return imported;
};

/**
 * Discord の HTTP Interactions を受け取る handler を作る。
 * Web 標準の Request と Response を扱うので、Workers でも Node.js でも使える。
 */
export const createInteractionHandler = <Env = unknown>(
  app: Disact,
  options: InteractionHandlerOptions<Env>,
): InteractionHandler<Env> => {
  /**
   * リクエストの実行環境から、公開鍵の 16 進数の文字列を決める。
   */
  const publicKeyHex = (context: RequestContext<Env>): string => {
    const { publicKey } = options;
    if (typeof publicKey === "string") return publicKey;
    if (context.env === undefined) {
      throw new TypeError(
        "publicKey に関数を渡した場合は、handler の第 2 引数に env を渡してください",
      );
    }
    return publicKey(context.env);
  };

  const route = createInteractionRouter(app, options);
  const { rest } = disactSettings(app);

  /**
   * interaction の種類に応じて応答を作る。処理しない interaction なら undefined を返す。
   */
  const respond = async (
    interaction: APIInteraction,
    context: RequestContext<Env>,
  ): Promise<InteractionResponse | undefined> => {
    // PING は HTTP Interactions のエンドポイントの確認にだけ使われる
    if (interaction.type === 1) return { type: 1 };
    return route(interaction, { waitUntil: context.waitUntil });
  };

  return async (request, context = {}) => {
    if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
    const signature = request.headers.get("x-signature-ed25519");
    const timestamp = request.headers.get("x-signature-timestamp");
    const body = await request.text();
    if (
      signature === null ||
      timestamp === null ||
      !(await verifySignature(await publicKeyOf(publicKeyHex(context)), signature, timestamp, body))
    ) {
      return new Response("Invalid signature", { status: 401 });
    }

    let interaction: APIInteraction;
    try {
      // 署名を検証済みなので、Discord が送った interaction として扱う
      interaction = JSON.parse(body) as APIInteraction;
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    try {
      const response = await respond(interaction, context);
      if (response === undefined) return new Response("Unhandled interaction", { status: 400 });
      if (responseFiles(response).length > 0) {
        // HTTP レスポンスとして返せるのは JSON だけなので、添付ファイルのある応答は callback エンドポイントに
        // multipart/form-data で送り、元のリクエストには本文の無い 202 を返す（Discord のドキュメントに従う）
        await sendInteractionCallback(interaction, response, rest);
        return new Response(null, { status: 202 });
      }
      // files: [] などが JSON に残らないよう、添付ファイルを取り除いてから返す
      return Response.json(splitResponseFiles(response).response);
    } catch (error) {
      options.onError?.(error);
      return new Response("Internal Server Error", { status: 500 });
    }
  };
};
