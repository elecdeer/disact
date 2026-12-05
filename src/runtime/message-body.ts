import type {
  APIInteractionResponse,
  APIInteractionResponseCallbackData,
  InteractionResponseType,
} from "discord-api-types/v10";
import type { MessageFile, MessageFileData } from "../core/components/message.ts";

/** メッセージの送信・更新に使う JSON と、添付ファイル */
export type MessageData = APIInteractionResponseCallbackData & {
  /** 添付ファイル。あれば multipart/form-data で送る */
  readonly files?: readonly MessageFile[];
};

/**
 * interaction への応答。メッセージを送る応答（type 4 / 7）には添付ファイルを含められる。
 */
export type InteractionResponse =
  | Exclude<
      APIInteractionResponse,
      {
        type:
          | InteractionResponseType.ChannelMessageWithSource
          | InteractionResponseType.UpdateMessage;
      }
    >
  | { type: InteractionResponseType.ChannelMessageWithSource; data: MessageData }
  | { type: InteractionResponseType.UpdateMessage; data?: MessageData };

/** fetch に渡す body と、それに合わせたヘッダー */
export interface EncodedBody {
  readonly body: string | FormData;
  readonly headers: Record<string, string>;
}

/**
 * 応答に含まれる添付ファイルを返す。無ければ空の配列。
 */
export const responseFiles = (response: InteractionResponse): readonly MessageFile[] =>
  (response.type === 4 || response.type === 7) && response.data !== undefined
    ? (response.data.files ?? [])
    : [];

/**
 * メッセージの JSON から添付ファイルを取り除き、代わりに attachments を入れる。
 * attachments の id は files[n] の n に対応させる。
 */
export const splitFiles = (
  data: MessageData,
): {
  readonly data: APIInteractionResponseCallbackData;
  readonly files: readonly MessageFile[];
} => {
  const { files = [], ...rest } = data;
  if (files.length === 0) return { data: rest, files };
  return {
    data: {
      ...rest,
      attachments: files.map((file, index) => ({
        id: index,
        filename: file.name,
        description: file.description,
      })),
    },
    files,
  };
};

/**
 * 応答から添付ファイルを取り除き、代わりに data.attachments を入れる。
 */
export const splitResponseFiles = (
  response: InteractionResponse,
): { readonly response: APIInteractionResponse; readonly files: readonly MessageFile[] } => {
  if ((response.type !== 4 && response.type !== 7) || response.data === undefined) {
    return { response, files: [] };
  }
  const { data, files } = splitFiles(response.data);
  return { response: { type: response.type, data }, files };
};

/**
 * Discord に送る body を作る。添付ファイルがあれば multipart/form-data（payload_json と files[n]）、
 * 無ければ JSON にする。
 * FormData の content-type は境界の文字列を含むので、fetch に付けさせる（ヘッダーには入れない）。
 */
export const encodeBody = (json: unknown, files: readonly MessageFile[]): EncodedBody => {
  if (files.length === 0) {
    return { body: JSON.stringify(json), headers: { "content-type": "application/json" } };
  }
  const form = new FormData();
  form.append("payload_json", JSON.stringify(json));
  files.forEach((file, index) => {
    form.append(`files[${index}]`, toBlob(file.data), file.name);
  });
  return { body: form, headers: {} };
};

/**
 * 添付ファイルの中身を Blob にする。
 */
export const toBlob = (data: MessageFileData): Blob => {
  if (data instanceof Blob) return data;
  if (typeof data === "string" || data instanceof ArrayBuffer) return new Blob([data]);
  // SharedArrayBuffer を元にした Uint8Array は Blob に渡せないので、ArrayBuffer にコピーする
  return new Blob([new Uint8Array(data)]);
};
