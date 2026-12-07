import type { APIApplicationCommandInteraction, APIInteraction } from "discord-api-types/v10";
import { waitForAcknowledgement } from "./acknowledge.ts";
import { type Disact, type DispatchOptions, disactSettings, SUSPENSE_MARGIN_MS } from "./app.ts";
import { type CommandOptions, createCommandOptions } from "./command-options.ts";
import type { InteractionResponse, MessageData } from "./message-body.ts";
import { updateData } from "./responder.ts";
import { createInteractionWebhook } from "./rest.ts";
import type { ViewDefinition } from "./view.ts";

const FLAG_EPHEMERAL = 1 << 6;

/** コマンドの handler に渡される補助関数 */
export interface CommandContext {
  /** view を描画して、メッセージで返信する応答を作る */
  readonly reply: <P extends object>(
    view: ViewDefinition<P>,
    props: P,
    options?: { readonly ephemeral?: boolean },
  ) => Promise<InteractionResponse>;
  /** コマンドのオプション（引数）を読む */
  readonly options: CommandOptions;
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

/**
 * interaction の振り分けの設定。HTTP Interactions と Gateway の handler で共通。
 * rest と deferAfterMs は createDisact に渡したものを使う
 */
export interface InteractionRouterOptions {
  /** コマンド名ごとの handler */
  readonly commands?: Readonly<Record<string, CommandDefinition>>;
  /** disact が処理しなかった interaction の応答を作る */
  readonly fallback?: (
    interaction: APIInteraction,
  ) => InteractionResponse | undefined | Promise<InteractionResponse | undefined>;
}

/**
 * interaction の種類に応じて最初の応答を作る。処理しない interaction なら undefined を返す。
 * PING（type 1）は HTTP Interactions にしか来ないので扱わない。
 */
export type InteractionRouter = (
  interaction: APIInteraction,
  context: DispatchOptions,
) => Promise<InteractionResponse | undefined>;

/**
 * コマンド・コンポーネント・modal の submit・fallback に振り分ける InteractionRouter を作る。
 */
export const createInteractionRouter = (
  app: Disact,
  options: InteractionRouterOptions,
): InteractionRouter => {
  const { rest, deferAfterMs } = disactSettings(app);

  /**
   * スラッシュコマンドなどを処理する。遅ければ先に defer し、結果を webhook で送る。
   */
  const handleCommand = async (
    interaction: APIApplicationCommandInteraction,
    definition: CommandDefinition,
    { waitUntil, acknowledged }: DispatchOptions,
  ): Promise<InteractionResponse> => {
    const handle = typeof definition === "function" ? definition : definition.handle;
    const ephemeral = typeof definition === "function" ? false : definition.ephemeral === true;
    const deadline = Date.now() + deferAfterMs - SUSPENSE_MARGIN_MS;
    const webhook = createInteractionWebhook(
      interaction.application_id,
      interaction.token,
      waitForAcknowledgement(rest, acknowledged),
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
      options: createCommandOptions(interaction),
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

  return async (interaction, context) => {
    switch (interaction.type) {
      case 2: {
        const definition = options.commands?.[interaction.data.name];
        if (definition !== undefined) return handleCommand(interaction, definition, context);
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
};
