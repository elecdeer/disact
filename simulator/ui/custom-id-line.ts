/** custom_id の値を含む行を分けたもの */
export interface CustomIdLine<T extends { readonly content: string }> {
  readonly before: readonly T[];
  /** 値の文字列リテラル（引用符を含む）のトークン */
  readonly value: readonly T[];
  readonly after: readonly T[];
  readonly customId: string;
}

const CUSTOM_ID_LINE = /^(\s*"custom_id": )("(?:[^"\\]|\\.)*")/;

/**
 * 整形した JSON の 1 行が `"custom_id": "..."` なら、値の部分のトークンを取り出す。
 */
export const splitCustomIdLine = <T extends { readonly content: string }>(
  tokens: readonly T[],
): CustomIdLine<T> | undefined => {
  const match = CUSTOM_ID_LINE.exec(tokens.map((token) => token.content).join(""));
  const [, key, literal] = match ?? [];
  if (key === undefined || literal === undefined) return undefined;
  const start = key.length;
  const end = start + literal.length;
  const parts: { before: T[]; value: T[]; after: T[] } = { before: [], value: [], after: [] };
  let position = 0;
  for (const token of tokens) {
    const part = position < start ? parts.before : position < end ? parts.value : parts.after;
    part.push(token);
    position += token.content.length;
  }
  // 正規表現で JSON の文字列リテラルだけを取り出しているので、JSON として読める
  const customId: unknown = JSON.parse(literal);
  return typeof customId === "string" ? { ...parts, customId } : undefined;
};
