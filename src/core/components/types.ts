import type { APIMessageComponentEmoji } from "discord-api-types/v10";
import type { DisactElement } from "../element.ts";
import type { MarkdownString } from "../markdown.ts";

/** ボタンや選択肢に付ける絵文字 */
export type Emoji = APIMessageComponentEmoji;

/** ラベルとして連結される子（Markdown として解釈されない） */
export type TextChildren =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | readonly TextChildren[];

/**
 * Markdown として描画される子。通常の文字列はエスケープされる。
 * 要素は書式（<b>・<ul>・<Mention> など）だけを置ける（ほかの要素は描画時にエラー）
 */
export type MarkdownChildren =
  | DisactElement
  | MarkdownString
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | readonly MarkdownChildren[];

/** handler の戻り値 */
export type HandlerResult = void | Promise<void>;
