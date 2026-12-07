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

export interface InteractionHandlerOptions extends InteractionRouterOptions {
  /** Discord の Developer Portal に表示されるアプリケーションの公開鍵（16 進数） */
  readonly publicKey: string;
  readonly onError?: (error: unknown) => void;
}

/** リクエストごとの実行環境 */
export interface RequestContext {
  /** 応答の後も続く処理を登録する（Workers の ExecutionContext.waitUntil など） */
  readonly waitUntil?: (promise: Promise<unknown>) => void;
}

export type InteractionHandler = (request: Request, context?: RequestContext) => Promise<Response>;

/**
 * Discord の HTTP Interactions を受け取る handler を作る。
 * Web 標準の Request と Response を扱うので、Workers でも Node.js でも使える。
 */
export const createInteractionHandler = (
  app: Disact,
  options: InteractionHandlerOptions,
): InteractionHandler => {
  const publicKey = importPublicKey(options.publicKey);

  const route = createInteractionRouter(app, options);
  const { rest } = disactSettings(app);

  /**
   * interaction の種類に応じて応答を作る。処理しない interaction なら undefined を返す。
   */
  const respond = async (
    interaction: APIInteraction,
    context: RequestContext,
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
      !(await verifySignature(await publicKey, signature, timestamp, body))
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
