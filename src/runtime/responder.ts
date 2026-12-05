import type { APIMessage, APIModalInteractionResponseCallbackData } from "discord-api-types/v10";
import { DisactError } from "../core/errors.ts";
import type { SerializedMessage } from "../core/components/message.ts";
import {
  applyReuse,
  createAttachmentTracker,
  type ExistingAttachment,
  type InteractionResponse,
  type MessageData,
  splitFiles,
} from "./message-body.ts";
import { createInteractionWebhook, type DiscordRestOptions } from "./rest.ts";

const FLAG_EPHEMERAL = 1 << 6;
const FLAG_IS_COMPONENTS_V2 = 1 << 15;

/**
 * interaction への応答を管理する。
 * 最初の応答は HTTP レスポンス（initial）として返し、2 回目以降は webhook で送る。
 */
export interface Responder {
  /** 最初の応答。いずれかの応答をした時点で解決する */
  readonly initial: Promise<InteractionResponse>;
  /** 最初の応答を済ませたか */
  readonly responded: () => boolean;
  /** 元のメッセージを更新する */
  readonly update: (message: SerializedMessage) => Promise<void>;
  /** 操作したユーザーにだけ見えるテキストを送る */
  readonly ephemeral: (content: string) => Promise<void>;
  /** まだ応答していなければ、メッセージを変えずに応答だけ済ませる（後から update できる） */
  readonly defer: () => void;
  /** modal を開く。最初の応答でしか開けないので、応答済みならエラーにする */
  readonly modal: (data: APIModalInteractionResponseCallbackData) => void;
  /** 元のメッセージの今の内容を取得する */
  readonly original: () => Promise<APIMessage>;
}

/**
 * Responder を作る。
 */
export const createResponder = (
  interaction: {
    readonly application_id: string;
    readonly token: string;
    /** 操作されたメッセージ。添付ファイルを reuse で使い回すのに使う */
    readonly message?: { readonly attachments?: readonly ExistingAttachment[] };
  },
  rest: DiscordRestOptions = {},
): Responder => {
  const initial = Promise.withResolvers<InteractionResponse>();
  // 部品の操作では、元のメッセージは操作されたメッセージ（type 6 / 7 の応答はそれを編集する）
  const tracker = createAttachmentTracker(interaction.message?.attachments);
  const webhook = createInteractionWebhook(
    interaction.application_id,
    interaction.token,
    rest,
    tracker,
  );
  let responded = false;

  /**
   * まだ応答していなければ、response を最初の応答にする。応答できたら true を返す。
   */
  const respond = (response: InteractionResponse): boolean => {
    if (responded) return false;
    responded = true;
    initial.resolve(response);
    return true;
  };

  return {
    initial: initial.promise,
    responded: () => responded,
    update: async (message) => {
      if (responded) {
        await webhook.editOriginal(updateData(message));
        return;
      }
      const data = applyReuse(updateData(message), tracker.existing());
      respond({ type: 7, data });
      // 最初の応答では Discord から添付の id が返らないので、新しくアップロードしたものは次に送り直す
      tracker.record(splitFiles(data).data.attachments, undefined);
    },
    ephemeral: async (content) => {
      const data = { content, flags: FLAG_EPHEMERAL, allowed_mentions: { parse: [] } };
      if (!respond({ type: 4, data })) await webhook.followup(data);
    },
    defer: () => {
      respond({ type: 6 });
    },
    modal: (data) => {
      if (!respond({ type: 9, data })) {
        throw new DisactError(
          "modal は最初の応答でしか開けません。flush した後や、処理が遅れて自動で defer した後には open できません",
          [],
        );
      }
    },
    original: webhook.getOriginal,
  };
};

/**
 * メッセージの更新に使う JSON にする。
 * 更新では ephemeral などのフラグを変えられないため、Components V2 のフラグだけを残す。
 * 添付ファイルがあれば一緒に送る（無ければ attachments を送らないので、以前の添付は残る）。
 */
export const updateData = (message: SerializedMessage): MessageData => {
  const data = {
    flags: message.flags & FLAG_IS_COMPONENTS_V2,
    components: message.components,
    allowed_mentions: message.allowed_mentions,
  };
  return message.files === undefined ? data : { ...data, files: message.files };
};
