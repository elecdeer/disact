import type { MessageFile } from "../core/components/message.ts";
import { type MessageData, toBlob } from "../runtime/message-body.ts";

// テストでは、Discord が添付に振る id の代わりに、ファイルのオブジェクトごとに id を振る。
// テスト用のメッセージ（interaction の message）とモックの REST で同じ id を使い、reuse で残した添付を引けるようにする
const ids = new WeakMap<MessageFile, string>();
let count = 0n;

/**
 * 添付ファイルの id を返す。初めてのファイルなら新しく振る。
 */
export const attachmentIdOf = (file: MessageFile): string => {
  const known = ids.get(file);
  if (known !== undefined) return known;
  count += 1n;
  const id = String(600000000000000000n + count);
  ids.set(file, id);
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
