import type { APIAllowedMentions, APIMessageTopLevelComponent } from "discord-api-types/v10";
import type { DisactNode } from "../element.ts";
import { createHost } from "../host.ts";
import { File, MediaGallery, Separator, TextDisplay } from "./content.ts";
import { ActionRow, Container, Section } from "./layout.ts";
import { Raw } from "./raw.ts";

const FLAG_EPHEMERAL = 1 << 6;
const FLAG_SUPPRESS_NOTIFICATIONS = 1 << 12;
const FLAG_IS_COMPONENTS_V2 = 1 << 15;

/** メッセージの送信・更新に使う JSON */
export interface SerializedMessage {
  readonly flags: number;
  readonly components: APIMessageTopLevelComponent[];
  readonly allowed_mentions: APIAllowedMentions;
}

export interface MessageProps {
  /** 実行したユーザーにだけ表示する */
  readonly ephemeral?: boolean;
  /** プッシュ通知とデスクトップ通知を送らない */
  readonly suppressNotifications?: boolean;
  /** メンションで通知する対象。省略時は誰にも通知しない */
  readonly allowedMentions?: APIAllowedMentions;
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
      [ActionRow, TextDisplay, Section, MediaGallery, Separator, File, Container, Raw],
      { min: 1 },
    );
    let flags = FLAG_IS_COMPONENTS_V2;
    if (props.ephemeral === true) flags |= FLAG_EPHEMERAL;
    if (props.suppressNotifications === true) flags |= FLAG_SUPPRESS_NOTIFICATIONS;
    return {
      flags,
      components,
      // メッセージの編集時も、省略すると既定の解釈でメンションが通知されるため常に送る
      allowed_mentions: props.allowedMentions ?? { parse: [] },
    };
  },
});
