import type { APIApplicationCommandInteraction, APIInteraction } from "discord-api-types/v10";
import { DEFAULT_DEFER_AFTER_MS, type Disact, SUSPENSE_MARGIN_MS } from "../runtime/app.ts";
import {
  type InteractionResponse,
  type MessageData,
  responseFiles,
  splitResponseFiles,
} from "../runtime/message-body.ts";
import { updateData } from "../runtime/responder.ts";
import {
  createInteractionWebhook,
  type DiscordRestOptions,
  sendInteractionCallback,
} from "../runtime/rest.ts";
import type { ViewDefinition } from "../runtime/view.ts";
import { importPublicKey, verifySignature } from "./verify.ts";

const FLAG_EPHEMERAL = 1 << 6;

/** コマンドの handler に渡される補助関数 */
export interface CommandContext {
  /** view を描画して、メッセージで返信する応答を作る */
  readonly reply: <P extends object>(
    view: ViewDefinition<P>,
    props: P,
    options?: { readonly ephemeral?: boolean },
  ) => Promise<InteractionResponse>;
}

export type CommandHandler = (
  interaction: APIApplicationCommandInteraction,
  context: CommandContext,
) => InteractionResponse | Promise<InteractionResponse>;

export type CommandDefinition =
  | CommandHandler
  | {
      readonly handle: CommandHandler;
      /** 処理が遅く先に応答する（defer）場合に、返信を本人だけに見せるか */
      readonly ephemeral?: boolean;
    };

export interface InteractionHandlerOptions {
  /** Discord の Developer Portal に表示されるアプリケーションの公開鍵（16 進数） */
  readonly publicKey: string;
  /** コマンド名ごとの handler */
  readonly commands?: Readonly<Record<string, CommandDefinition>>;
  /** disact が処理しなかった interaction の応答を作る */
  readonly fallback?: (
    interaction: APIInteraction,
  ) => InteractionResponse | undefined | Promise<InteractionResponse | undefined>;
  /** コマンドの処理がこの時間を超えたら、先に応答（defer）だけ返す。省略時は 2000 ミリ秒 */
  readonly deferAfterMs?: number;
  readonly rest?: DiscordRestOptions;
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

  /**
   * スラッシュコマンドなどを処理する。遅ければ先に defer し、結果を webhook で送る。
   */
  const handleCommand = async (
    interaction: APIApplicationCommandInteraction,
    definition: CommandDefinition,
    waitUntil: ((promise: Promise<unknown>) => void) | undefined,
  ): Promise<InteractionResponse> => {
    const handle = typeof definition === "function" ? definition : definition.handle;
    const ephemeral = typeof definition === "function" ? false : definition.ephemeral === true;
    const deferAfterMs = options.deferAfterMs ?? DEFAULT_DEFER_AFTER_MS;
    const deadline = Date.now() + deferAfterMs - SUSPENSE_MARGIN_MS;
    const webhook = createInteractionWebhook(
      interaction.application_id,
      interaction.token,
      options.rest,
    );
    // defer した後の返信（fallback）の編集と、Suspense の中身での編集が並行すると、
    // 後から送った中身の編集が先に反映され、fallback で上書きされうる。送った順に 1 つずつ送る
    let editing: Promise<void> = Promise.resolve();
    const editOriginal = (data: MessageData): Promise<void> => {
      const edited = editing.then(() => webhook.editOriginal(data));
      editing = edited.catch(() => {});
      return edited;
    };
    const context: CommandContext = {
      reply: async (view, props, replyOptions = {}) => {
        const message = await app.renderMessage(view, props, {
          interaction,
          // Suspense の中身が間に合わなければ fallback で返信し、中身ができたら元のメッセージを編集する
          deadline,
          onUpdate: (updated) => editOriginal(updateData(updated)),
          fetchCurrent: () => webhook.getOriginal(),
          waitUntil,
        });
        const flags =
          replyOptions.ephemeral === true ? message.flags | FLAG_EPHEMERAL : message.flags;
        return { type: 4, data: { ...message, flags } };
      },
    };

    const result = Promise.resolve().then(() => handle(interaction, context));
    const deferred = Promise.withResolvers<"deferred">();
    const timer = setTimeout(() => deferred.resolve("deferred"), deferAfterMs);
    const first = await Promise.race([result, deferred.promise]).finally(() => clearTimeout(timer));
    if (first !== "deferred") return first;

    waitUntil?.(
      result.then(async (response) => {
        if (response.type !== 4 || response.data === undefined) {
          throw new Error(
            `コマンド「${interaction.data.name}」が応答の期限を過ぎた後に、メッセージ以外の応答（type ${response.type}）を返しました`,
          );
        }
        const { flags = 0, components = [], allowed_mentions, files } = response.data;
        await editOriginal(
          updateData({
            flags,
            components,
            allowed_mentions: allowed_mentions ?? { parse: [] },
            ...(files === undefined ? {} : { files }),
          }),
        );
      }),
    );
    return { type: 5, data: { flags: ephemeral ? FLAG_EPHEMERAL : 0 } };
  };

  /**
   * interaction の種類に応じて応答を作る。処理しない interaction なら undefined を返す。
   */
  const respond = async (
    interaction: APIInteraction,
    context: RequestContext,
  ): Promise<InteractionResponse | undefined> => {
    switch (interaction.type) {
      case 1:
        return { type: 1 };
      case 2: {
        const definition = options.commands?.[interaction.data.name];
        if (definition !== undefined) {
          return handleCommand(interaction, definition, context.waitUntil);
        }
        break;
      }
      case 3: {
        const response = await app.dispatchComponent(interaction, context);
        if (response !== undefined) return response;
        break;
      }
      case 5: {
        const response = await app.dispatchModalSubmit(interaction, context);
        if (response !== undefined) return response;
        break;
      }
    }
    return options.fallback?.(interaction);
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
        await sendInteractionCallback(interaction, response, options.rest);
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
