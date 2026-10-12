import type { APIMessageComponentEmoji } from "discord-api-types/v10";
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

/** Markdown として描画される子。通常の文字列はエスケープされる */
export type MarkdownChildren =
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
