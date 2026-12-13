import type {
  APIApplicationCommandInteraction,
  APIInteraction,
  APIModalSubmitInteraction,
} from "discord-api-types/v10";
import { parseModalValues, strictValues } from "../modal/values.ts";
import { waitForAcknowledgement } from "./acknowledge.ts";
import { type Disact, type DispatchOptions, SUSPENSE_MARGIN_MS } from "./app.ts";
import {
  type COMMAND_MODAL_SUBMIT,
  type CommandModalSubmit,
  commandModalSubmit,
  isModalRejection,
  rejectModal,
} from "./command.ts";
import { type CommandOptions, createCommandOptions } from "./command-options.ts";
import { decodeCommandModalCustomId } from "./custom-id.ts";
import type { InteractionResponse, MessageData } from "./message-body.ts";
import { updateData } from "./responder.ts";
import { createInteractionWebhook } from "./rest.ts";
import type { ViewDefinition } from "./view.ts";

const FLAG_EPHEMERAL = 1 << 6;

/** view を描画して、メッセージで返信する応答を作る */
export type ReplyFunction = <P extends object>(
  view: ViewDefinition<P>,
  props: P,
  options?: { readonly ephemeral?: boolean },
) => Promise<InteractionResponse>;

/** コマンドの handler に渡される補助関数 */
export interface CommandContext {
  /** view を描画して、メッセージで返信する応答を作る */
  readonly reply: ReplyFunction;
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
      /**
       * defineCommand で作った定義の、modal の submit の処理。disact の内部で使う
       * @internal
       */
      readonly [COMMAND_MODAL_SUBMIT]?: CommandModalSubmit;
    };

/**
 * interaction の振り分けの設定。HTTP Interactions と Gateway の handler で共通。
 * rest と deferAfterMs は createDisact に渡したものを使う
 */
export interface InteractionRouterOptions {
  /** コマンド名ごとの handler。modal を開くコマンドは defineCommand で定義する */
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
 * 操作したユーザーにだけ見えるテキストの応答を作る。
 */
const ephemeralResponse = (content: string): InteractionResponse => ({
  type: 4,
  data: { content, flags: FLAG_EPHEMERAL, allowed_mentions: { parse: [] } },
});

/**
 * コマンド・コンポーネント・modal の submit・fallback に振り分ける InteractionRouter を作る。
 */
export const createInteractionRouter = (
  app: Disact,
  options: InteractionRouterOptions,
): InteractionRouter => {
  const { rest, deferAfterMs, dev, messages } = app._settings;

  /**
   * コマンドや、コマンドから開いた modal の submit の handler を実行する。
   * 遅ければ先に defer し、結果を webhook で送る。
   */
  const respond = async (
    interaction: APIApplicationCommandInteraction | APIModalSubmitInteraction,
    /** エラーメッセージに出す名前 */
    label: string,
    ephemeral: boolean,
    handle: (reply: ReplyFunction) => InteractionResponse | Promise<InteractionResponse>,
    { waitUntil, acknowledged }: DispatchOptions,
  ): Promise<InteractionResponse> => {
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
    const reply: ReplyFunction = async (view, props, replyOptions = {}) => {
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
    };

    const result = Promise.resolve()
      .then(() => handle(reply))
      .catch((error: unknown) => {
        // modal の reject は、理由を本人にだけ返す
        if (isModalRejection(error)) return ephemeralResponse(error.message);
        throw error;
      });
    const deferred = Promise.withResolvers<"deferred">();
    const timer = setTimeout(() => deferred.resolve("deferred"), deferAfterMs);
    const first = await Promise.race([result, deferred.promise]).finally(() => clearTimeout(timer));
    if (first !== "deferred") return first;

    waitUntil?.(
      result.then(async (response) => {
        if (response.type !== 4 || response.data === undefined) {
          throw new Error(
            `${label}が応答の期限を過ぎた後に、メッセージ以外の応答（type ${response.type}）を返しました。modal は最初の応答でしか開けません`,
          );
        }
        const { flags = 0, components = [], allowed_mentions, files, content } = response.data;
        if (components.length === 0 && content !== undefined) {
          // reject などのテキストだけの応答。defer の後なので、本人だけに見せるかは defer の時点で決まっている
          await editOriginal({ content, allowed_mentions: { parse: [] } });
          return;
        }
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
   * スラッシュコマンドなどを処理する。
   */
  const handleCommand = (
    interaction: APIApplicationCommandInteraction,
    definition: CommandDefinition,
    dispatch: DispatchOptions,
  ): Promise<InteractionResponse> => {
    const handle = typeof definition === "function" ? definition : definition.handle;
    const ephemeral = typeof definition === "function" ? false : definition.ephemeral === true;
    const commandOptions = createCommandOptions(interaction);
    return respond(
      interaction,
      `コマンド「${interaction.data.name}」`,
      ephemeral,
      (reply) => handle(interaction, { reply, options: commandOptions }),
      dispatch,
    );
  };

  /**
   * defineCommand で開いた modal の submit を処理する。コマンドから開いた modal でなければ undefined を返す。
   */
  const handleCommandModal = async (
    interaction: APIModalSubmitInteraction,
    dispatch: DispatchOptions,
  ): Promise<InteractionResponse | undefined> => {
    const decoded = decodeCommandModalCustomId(interaction.data.custom_id);
    if (decoded === undefined) return undefined;
    const definition = options.commands?.[decoded.command];
    const submit = definition === undefined ? undefined : commandModalSubmit(definition);
    // コマンドを消したか、modal を開かない定義に変えた後に、前に開いた modal が送られた
    if (definition === undefined || submit === undefined)
      return ephemeralResponse(messages.expired);

    const user = interaction.member?.user ?? interaction.user;
    if (user === undefined) throw new TypeError("interaction に操作したユーザーの情報がありません");
    const values = parseModalValues(interaction.data);
    const ephemeral = typeof definition === "function" ? false : definition.ephemeral === true;
    return respond(
      interaction,
      `コマンド「${decoded.command}」の modal の submit`,
      ephemeral,
      (reply) =>
        submit(dev ? strictValues(values) : values, decoded.props, {
          reply,
          reject: rejectModal,
          user,
          interaction,
        }),
      dispatch,
    );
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
        // コマンドから開いた modal の custom_id も disact の形なので、view の modal より先に調べる
        const response =
          (await handleCommandModal(interaction, context)) ??
          (await app.dispatchModalSubmit(interaction, context));
        if (response !== undefined) return response;
        break;
      }
    }
    return options.fallback?.(interaction);
  };
};
