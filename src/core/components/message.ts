import type { APIAllowedMentions, APIMessageTopLevelComponent } from "discord-api-types/v10";
import type { DisactNode } from "../element.ts";
import { createHost } from "../host.ts";
import { File, MediaGallery, Separator, TextDisplay } from "./content.ts";
import { ActionRow, Collapsible, Container, Section } from "./layout.ts";
import { Raw } from "./raw.ts";
import { checkMaxLength } from "./validate.ts";

const FLAG_EPHEMERAL = 1 << 6;
const FLAG_SUPPRESS_NOTIFICATIONS = 1 << 12;
const FLAG_IS_COMPONENTS_V2 = 1 << 15;
const MAX_FILE_DESCRIPTION = 1024;

/**
 * 添付ファイルの中身。Web 標準の型だけを受け付ける（Workers と Node.js の両方で扱えるようにするため）。
 * 文字列は UTF-8 のテキストとして送る
 */
export type MessageFileData = Blob | ArrayBuffer | Uint8Array | string;

/** メッセージに添付するファイル */
export interface MessageFile {
  /** ファイル名。コンポーネントからは `attachment://<name>` で参照する */
  readonly name: string;
  /**
   * 中身。関数を渡すと、アップロードするときにだけ呼ぶ（reuse で使い回すときは呼ばない）。
   * 画像の生成など、重い処理を省くのに使う
   */
  readonly data: MessageFileData | (() => MessageFileData | Promise<MessageFileData>);
  /** 代替テキスト（最大 1024 文字） */
  readonly description?: string;
  /**
   * 元のメッセージに同じ名前の添付があれば、アップロードし直さずにそれを残す。無ければアップロードする。
   * 中身を比べずに名前だけで決めるので、中身が変わりうるファイルには付けない
   */
  readonly reuse?: boolean;
}

/** メッセージの送信・更新に使う JSON と添付ファイル */
export interface SerializedMessage {
  readonly flags: number;
  readonly components: APIMessageTopLevelComponent[];
  readonly allowed_mentions: APIAllowedMentions;
  /** 添付ファイル。添付が無ければ持たない */
  readonly files?: readonly MessageFile[];
}

export interface MessageProps {
  /** 実行したユーザーにだけ表示する */
  readonly ephemeral?: boolean;
  /** プッシュ通知とデスクトップ通知を送らない */
  readonly suppressNotifications?: boolean;
  /** メンションで通知する対象。省略時は誰にも通知しない */
  readonly allowedMentions?: APIAllowedMentions;
  /**
   * 添付するファイル。File・Thumbnail・MediaGalleryItem から `attachment://<name>` で参照する。
   * 指定した描画では、更新のたびにアップロードし直し、以前の添付を置き換える
   */
  readonly files?: readonly MessageFile[];
  readonly children?: DisactNode;
}

/**
 * メッセージ全体。ルートに置いて、メッセージ単位の設定を指定する。
 * 省略した場合は既定の設定で包んだものとして扱う。
 */
export const Message = createHost<MessageProps, SerializedMessage>({
  name: "Message",
  serialize(node, context) {
    const { props } = node;
    const components = context.children(
      node,
      [ActionRow, TextDisplay, Section, MediaGallery, Separator, File, Container, Collapsible, Raw],
      { min: 1 },
    );
    let flags = FLAG_IS_COMPONENTS_V2;
    if (props.ephemeral === true) flags |= FLAG_EPHEMERAL;
    if (props.suppressNotifications === true) flags |= FLAG_SUPPRESS_NOTIFICATIONS;
    const names = new Set<string>();
    for (const file of props.files ?? []) {
      if (names.has(file.name))
        context.fail(node, `添付ファイルの名前「${file.name}」が重複しています`);
      names.add(file.name);
      checkMaxLength(context, node, "files の description", file.description, MAX_FILE_DESCRIPTION);
    }
    const message: SerializedMessage = {
      flags,
      components,
      // メッセージの編集時も、省略すると既定の解釈でメンションが通知されるため常に送る
      allowed_mentions: props.allowedMentions ?? { parse: [] },
    };
    // 添付が無いメッセージは今までどおり JSON で送るので、空の files も持たせない
    return props.files === undefined || props.files.length === 0
      ? message
      : { ...message, files: props.files };
  },
});
