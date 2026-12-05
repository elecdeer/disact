const MARKDOWN: unique symbol = Symbol.for("disact.markdown");

/**
 * エスケープ済み、または意図して書かれた Markdown 文字列。
 * 通常の string は描画時にエスケープされるが、これはそのまま出力される。
 */
export interface MarkdownString {
  readonly [MARKDOWN]: true;
  readonly value: string;
}

/** mdText テンプレートに埋め込める値 */
export type MarkdownInterpolation = string | number | bigint | MarkdownString;

// 行のどこにあっても書式になりうる文字。
// `<` はメンション・タイムスタンプ・カスタム絵文字、`[` `]` はマスクリンクを防ぐために含める。
const INLINE_SPECIAL = /[\\*_~`|<[\]]/g;
// 行頭でのみ書式になる記号（見出し・引用・リスト・サブテキスト）
const LINE_START_SPECIAL = /^(\s*)([#>+-])/gm;
// 行頭の番号付きリスト
const LINE_START_ORDERED = /^(\s*\d+)\./gm;

/**
 * Discord の Markdown として解釈されないよう、文字列をエスケープする。
 * atLineStart が false なら、文字列の先頭は行の途中にあるものとして扱う。
 * Discord はバックスラッシュの後ろの英数字以外の文字を文字どおりに表示する。
 */
export const escapeMarkdown = (text: string, atLineStart = true): string => {
  // 行の途中から始まる文字列は、先頭を行頭として扱わない（"集計 " に続く "-1" など）
  const prefix = atLineStart ? "" : "a";
  return (prefix + text)
    .replace(INLINE_SPECIAL, "\\$&")
    .replace(LINE_START_SPECIAL, "$1\\$2")
    .replace(LINE_START_ORDERED, "$1\\.")
    .slice(prefix.length);
};

/**
 * 値が MarkdownString かどうかを判定する。
 */
export const isMarkdown = (value: unknown): value is MarkdownString => {
  return typeof value === "object" && value !== null && MARKDOWN in value;
};

/**
 * 文字列をエスケープせずに Markdown として扱う。
 * ユーザー入力など信頼できない文字列には使わないこと。
 */
export const rawMarkdown = (text: string): MarkdownString => {
  return { [MARKDOWN]: true, value: text };
};

/**
 * Markdown を書くためのタグ付きテンプレート。
 * テンプレートのリテラル部分はそのまま、埋め込んだ値はエスケープして連結する。
 *
 * @example mdText`**${user.name}** さんが参加しました`
 */
export const mdText = (
  strings: TemplateStringsArray,
  ...values: readonly MarkdownInterpolation[]
): MarkdownString => {
  let result = strings[0] ?? "";
  values.forEach((value, i) => {
    result += isMarkdown(value)
      ? value.value
      : escapeMarkdown(String(value), result === "" || result.endsWith("\n"));
    result += strings[i + 1] ?? "";
  });
  return rawMarkdown(result);
};
