import type {
  APIInteractionResponse,
  APIInteractionResponseCallbackData,
  InteractionResponseType,
  RESTAPIAttachment,
} from "discord-api-types/v10";
import type { MessageFile, MessageFileData } from "../core/components/message.ts";

/**
 * メッセージの送信・更新に使う JSON と、添付ファイル。
 * attachments には残す既存の添付（id が文字列）を入れ、files にはアップロードするファイルを入れる
 */
export type MessageData = APIInteractionResponseCallbackData & {
  /** 添付ファイル。あれば multipart/form-data で送る */
  readonly files?: readonly MessageFile[];
};

/** メッセージに付いている添付ファイル */
export interface ExistingAttachment {
  readonly id: string;
  readonly filename: string;
}

/** アップロードするファイルの名前と中身 */
export interface Upload {
  readonly name: string;
  readonly blob: Blob;
}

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
 * reuse を指定したファイルのうち、同じ名前の添付が existing にあるものを、アップロードせずに残す。
 * 残すものは files から取り除き、既存の id で attachments に入れる。
 */
export const applyReuse = (
  data: MessageData,
  existing: ReadonlyMap<string, string>,
): MessageData => {
  const { files } = data;
  if (
    files === undefined ||
    !files.some((file) => file.reuse === true && existing.has(file.name))
  ) {
    return data;
  }
  const kept: RESTAPIAttachment[] = [];
  const uploads: MessageFile[] = [];
  for (const file of files) {
    const id = file.reuse === true ? existing.get(file.name) : undefined;
    if (id === undefined) {
      uploads.push(file);
    } else {
      kept.push({ id, filename: file.name, description: file.description });
    }
  }
  return { ...data, attachments: [...(data.attachments ?? []), ...kept], files: uploads };
};

/**
 * メッセージの JSON から添付ファイルを取り除き、代わりに attachments を入れる。
 * attachments には、残す既存の添付（applyReuse で入れたもの）に続けて、アップロードするファイルを
 * files[n] の n を id にして入れる。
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
      attachments: [
        ...(rest.attachments ?? []),
        ...files.map((file, index) => ({
          id: index,
          filename: file.name,
          description: file.description,
        })),
      ],
    },
    files,
  };
};

/** 元のメッセージに付いている添付ファイルを覚えておき、reuse で使い回せるようにする */
export interface AttachmentTracker {
  /** ファイル名から添付の id を引く */
  readonly existing: () => ReadonlyMap<string, string>;
  /**
   * 元のメッセージを送った（編集した）ことを記録する。sent は送った attachments、
   * returned は Discord が返したメッセージの添付（分からなければ undefined）。
   * 返されなければ、新しくアップロードしたものは id が分からないので忘れ、次は再びアップロードする
   */
  readonly record: (
    sent: readonly RESTAPIAttachment[] | undefined,
    returned: readonly ExistingAttachment[] | undefined,
  ) => void;
}

/**
 * AttachmentTracker を作る。initial には元のメッセージに付いている添付を渡す。
 */
export const createAttachmentTracker = (
  initial: readonly ExistingAttachment[] = [],
): AttachmentTracker => {
  let known = new Map(initial.map((attachment) => [attachment.filename, attachment.id]));
  return {
    existing: () => known,
    record: (sent, returned) => {
      if (returned !== undefined) {
        known = new Map(returned.map((attachment) => [attachment.filename, attachment.id]));
        return;
      }
      // attachments を送らなければ、Discord は以前の添付を残す
      if (sent === undefined) return;
      known = new Map(
        sent.flatMap((attachment) =>
          typeof attachment.id === "string" && attachment.filename !== undefined
            ? [[attachment.filename, attachment.id] as const]
            : [],
        ),
      );
    },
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
 * Discord に送る body を作る。アップロードするファイルがあれば multipart/form-data（payload_json と files[n]）、
 * 無ければ JSON にする。
 * FormData の content-type は境界の文字列を含むので、fetch に付けさせる（ヘッダーには入れない）。
 */
export const encodeBody = (json: unknown, uploads: readonly Upload[]): EncodedBody => {
  if (uploads.length === 0) {
    return { body: JSON.stringify(json), headers: { "content-type": "application/json" } };
  }
  const form = new FormData();
  form.append("payload_json", JSON.stringify(json));
  uploads.forEach((upload, index) => {
    form.append(`files[${index}]`, upload.blob, upload.name);
  });
  return { body: form, headers: {} };
};

/**
 * アップロードするファイルの中身を用意する。中身が関数なら、ここで呼ぶ。
 */
export const prepareUploads = (files: readonly MessageFile[]): Promise<Upload[]> =>
  Promise.all(files.map(async (file) => ({ name: file.name, blob: await fileBlob(file.data) })));

/**
 * 添付ファイルの中身を Blob にする。関数なら呼んだ結果を使う。
 */
export const fileBlob = async (data: MessageFile["data"]): Promise<Blob> =>
  toBlob(typeof data === "function" ? await data() : data);

/**
 * 添付ファイルの中身を Blob にする。
 */
export const toBlob = (data: MessageFileData): Blob => {
  if (data instanceof Blob) return data;
  if (typeof data === "string" || data instanceof ArrayBuffer) return new Blob([data]);
  // SharedArrayBuffer を元にした Uint8Array は Blob に渡せないので、ArrayBuffer にコピーする
  return new Blob([new Uint8Array(data)]);
};
