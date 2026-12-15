import type { APIModalSubmitInteraction, APIUser } from "discord-api-types/v10";
import { DisactError } from "../core/errors.ts";
import type { JsonValue } from "../core/json.ts";
import { renderToTree } from "../core/renderer.ts";
import { serializeModal } from "../core/serialize.ts";
import { type ModalDefinition, renderModal } from "../modal/define-modal.ts";
import { ModalRejection } from "../modal/registry.ts";
import { encodeCommandModalCustomId } from "./custom-id.ts";
import type { InteractionResponse } from "./message-body.ts";
import type { CommandContext, CommandDefinition, CommandHandler, ReplyFunction } from "./router.ts";

/** modal を開けるコマンドの handler に渡される補助関数 */
export interface ModalCommandContext<P extends object> extends CommandContext {
  /** コマンドの定義の modal を開く応答を作る。props は submit のときに onSubmit に渡る */
  readonly openModal: (props: P) => Promise<InteractionResponse>;
}

/** コマンドから開いた modal の onSubmit に渡される補助関数 */
export interface CommandModalSubmitContext {
  /** view を描画して、メッセージで返信する応答を作る */
  readonly reply: ReplyFunction;
  /** 入力値を受け付けず、理由を submit したユーザーにだけ表示する */
  readonly reject: (message: string) => never;
  /** submit したユーザー */
  readonly user: APIUser;
  readonly interaction: APIModalSubmitInteraction;
}

/** modal を開けるコマンドの定義 */
export interface ModalCommandDefinition<P extends object, V> {
  /** openModal で開く modal */
  readonly modal: ModalDefinition<P, V>;
  readonly handle: (
    interaction: Parameters<CommandHandler>[0],
    context: ModalCommandContext<P>,
  ) => InteractionResponse | Promise<InteractionResponse>;
  /** submit された値を受け取り、最初の応答を返す */
  readonly onSubmit: (
    values: V,
    props: P,
    context: CommandModalSubmitContext,
  ) => InteractionResponse | Promise<InteractionResponse>;
  /** 処理が遅く先に応答する（defer）場合に、返信（コマンドと submit の両方）を本人だけに見せるか */
  readonly ephemeral?: boolean;
}

/** submit を処理する関数。props と values の型は defineCommand の中で扱い、ここでは型を消す */
export type CommandModalSubmit = (
  values: Readonly<Record<string, unknown>>,
  props: JsonValue,
  context: CommandModalSubmitContext,
) => Promise<InteractionResponse>;

/**
 * defineCommand で作った定義に、modal の submit の処理を持たせるキー。
 * disact が 2 重に読み込まれても読めるよう、WeakMap ではなく Symbol.for のキーで定義自身に持たせる
 */
export const COMMAND_MODAL_SUBMIT: unique symbol = Symbol.for("disact.command-modal-submit");

/**
 * コマンドの定義から、modal の submit の処理を取り出す。modal を持たない定義なら undefined を返す。
 */
export const commandModalSubmit = (definition: CommandDefinition): CommandModalSubmit | undefined =>
  typeof definition === "function" ? undefined : definition[COMMAND_MODAL_SUBMIT];

/**
 * modal を開けるコマンドを定義する。handle の openModal で modal を開き、submit された値を onSubmit で受け取る。
 * modal の custom_id にはコマンド名と props を入れるので、props は JSON として保存できる小さな値にする。
 *
 * @example
 * feedback: defineCommand({
 *   modal: FeedbackModal,
 *   handle: (_, { openModal }) => openModal({ topic: "general" }),
 *   onSubmit: (values, props, { reply }) => reply(Thanks, { text: values.body }),
 * }),
 */
export const defineCommand = <P extends object, V>(
  definition: ModalCommandDefinition<P, V>,
): CommandDefinition => {
  const { modal } = definition;
  const submit: CommandModalSubmit = async (values, props, context) => {
    // 以下の型アサーションは、props が openModal(props: P) で custom_id に入れたものであることと、
    // values が modal の入力欄（Values のキーに型で結びついたもの）から作られたものであることに基づく
    let parsed: V;
    if (modal.schema === undefined) {
      parsed = values as V;
    } else {
      const result = await modal.schema["~standard"].validate(values);
      if (result.issues !== undefined) {
        return context.reject(result.issues.map((issue) => issue.message).join("\n"));
      }
      parsed = result.value;
    }
    return definition.onSubmit(parsed, props as P, context);
  };
  return {
    ephemeral: definition.ephemeral,
    handle: (interaction, context) =>
      definition.handle(interaction, {
        ...context,
        openModal: async (props) => {
          // defineModal の型で、props は JSON として保存できる値に限られている
          const customId = encodeCommandModalCustomId(interaction.data.name, props as JsonValue);
          if (customId === undefined) {
            throw new DisactError(
              `コマンド「${interaction.data.name}」の modal の props が custom_id に収まりません。props を小さくしてください`,
              [],
            );
          }
          const serialized = serializeModal(await renderToTree(await renderModal(modal, props)));
          return { type: 9, data: { custom_id: customId, ...serialized } };
        },
      }),
    [COMMAND_MODAL_SUBMIT]: submit,
  };
};

/**
 * reject で投げられた例外か判定する。
 */
export const isModalRejection = (error: unknown): error is ModalRejection =>
  error instanceof ModalRejection;

/**
 * reject の例外を投げる。
 */
export const rejectModal = (message: string): never => {
  throw new ModalRejection(message);
};
