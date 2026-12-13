import type { MessageFile } from "../core/components/message.ts";
import { type MessageData, toBlob } from "../runtime/message-body.ts";

// テストでは、Discord が添付に振る id の代わりに、ファイルのオブジェクトごとに id を振る。
// テスト用のメッセージ（interaction の message）とモックの REST で同じ id を使い、reuse で残した添付を引けるようにする
// disact が 2 重に読み込まれても同じ id を読めるよう、WeakMap ではなく Symbol.for のキーでファイル自身に持たせる
const ATTACHMENT_ID: unique symbol = Symbol.for("disact.testing.attachment-id");
let count = 0n;

/**
 * 添付ファイルの id を返す。初めてのファイルなら新しく振る。
 */
export const attachmentIdOf = (file: MessageFile): string => {
  if (ATTACHMENT_ID in file && typeof file[ATTACHMENT_ID] === "string") return file[ATTACHMENT_ID];
  count += 1n;
  const id = String(600000000000000000n + count);
  // 列挙されないプロパティにして、ファイルの複製や比較に影響させない
  Object.defineProperty(file, ATTACHMENT_ID, { value: id });
  return id;
};

/**
 * 添付ファイルの大きさ（バイト数）。中身が関数なら、呼ばずに 0 とする。
 */
export const attachmentSizeOf = (file: MessageFile): number =>
  typeof file.data === "function" ? 0 : toBlob(file.data).size;

/**
 * 送られたメッセージの JSON から、更新後の添付ファイルを決める。
 * attachments が無ければ files か今の添付のまま（Discord と同じく、attachments を送らない編集は添付を残す）。
 * あれば、既存の id で指定された今の添付と、新しくアップロードされた files を合わせる。
 */
export const resolveMessageFiles = (
  data: MessageData,
  current: readonly MessageFile[] | undefined,
): readonly MessageFile[] | undefined => {
  if (data.attachments === undefined) return data.files ?? current;
  const kept = data.attachments.flatMap((attachment) => {
    if (typeof attachment.id !== "string") return [];
    const file = current?.find((candidate) => attachmentIdOf(candidate) === attachment.id);
    return file === undefined ? [] : [file];
  });
  return [...kept, ...(data.files ?? [])];
};

/** テスト用のメッセージを送ったチャンネルの id */
export const TEST_CHANNEL_ID = "200000000000000001";

const FLAG_IS_COMPONENTS_V2 = 1 << 15;

/**
 * 添付ファイルの、Discord が返す情報（Attachment オブジェクト）。
 */
export const attachmentInfoOf = (file: MessageFile) => {
  const id = attachmentIdOf(file);
  const path = `${TEST_CHANNEL_ID}/${id}/${encodeURIComponent(file.name)}`;
  return {
    id,
    filename: file.name,
    description: file.description,
    size: attachmentSizeOf(file),
    url: `https://cdn.discordapp.com/attachments/${path}`,
    proxy_url: `https://media.discordapp.net/attachments/${path}`,
  };
};

/**
 * 部品の中の attachment://<ファイル名> を、Discord が返す形（添付の URL と attachment_id）にする。
 */
const resolveMedia = (value: unknown, files: ReadonlyMap<string, MessageFile>): unknown => {
  if (Array.isArray(value)) return value.map((item) => resolveMedia(item, files));
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.entries(value).map(([key, item]) => [key, resolveMedia(item, files)]);
  const resolved: Record<string, unknown> = Object.fromEntries(entries);
  const url = resolved.url;
  if (typeof url !== "string" || !url.startsWith("attachment://")) return resolved;
  const file = files.get(url.slice("attachment://".length));
  if (file === undefined) return resolved;
  const info = attachmentInfoOf(file);
  return { ...resolved, url: info.url, proxy_url: info.proxy_url, attachment_id: info.id };
};

/**
 * メッセージの添付ファイルを、Discord が返すメッセージの形にする。
 * Components V2 のメッセージでは、部品から参照している添付は attachments に入らず、
 * 部品のメディアの attachment_id にだけ入る。部品から参照していない添付は Discord が保存せず、
 * attachments にも入らず表示もされないので、attachments は常に空にする（どちらも本物の Discord で確かめた）。
 */
export const withDiscordAttachments = <
  T extends { readonly flags?: number; readonly components?: readonly unknown[] },
>(
  data: T,
  files: readonly MessageFile[] | undefined,
): T & { readonly attachments: ReturnType<typeof attachmentInfoOf>[] } => {
  const list = files ?? [];
  if (((data.flags ?? 0) & FLAG_IS_COMPONENTS_V2) === 0) {
    return { ...data, attachments: list.map(attachmentInfoOf) };
  }
  const byName = new Map(list.map((file) => [file.name, file]));
  // resolveMedia は部品の形を変えず、url を書き換えて項目を足すだけなので、元の型のまま扱う
  const components = resolveMedia(data.components, byName) as T["components"];
  return { ...data, components, attachments: [] };
};
