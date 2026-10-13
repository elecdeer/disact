import { Marked, type TokenizerExtension, type TokenizerThis, type Tokens } from "marked";

// Discord の Markdown を marked で読む。
// CommonMark との違い（`__` が下線、`||` のスポイラー、`-#` の subtext、`>>>` の複数行の引用、
// メンションやタイムスタンプ）を拡張で足し、Discord に無い書式（表・水平線・画像など）は無効にする

/**
 * 正規表現に一致したら、拡張のトークンを作る tokenizer を作る。
 */
const inlineRule = (
  name: string,
  start: string | RegExp,
  pattern: RegExp,
  build: (match: RegExpExecArray, lexer: TokenizerThis["lexer"]) => Record<string, unknown>,
): TokenizerExtension => ({
  name,
  level: "inline",
  start: (src) => {
    const index = typeof start === "string" ? src.indexOf(start) : src.search(start);
    return index < 0 ? undefined : index;
  },
  tokenizer(src) {
    const match = pattern.exec(src);
    if (match === null) return undefined;
    return { type: name, raw: match[0], ...build(match, this.lexer) };
  },
});

const inlineTokens = (lexer: TokenizerThis["lexer"], text: string) => lexer.inlineTokens(text);

const DISCORD_EXTENSIONS: TokenizerExtension[] = [
  // `__` は Discord では下線（CommonMark では強調）なので、標準の規則より先に読む
  inlineRule("underline", "__", /^__(?=\S)([\s\S]*?\S)__(?!_)/, (match, lexer) => ({
    tokens: inlineTokens(lexer, match[1] ?? ""),
  })),
  inlineRule("spoiler", "||", /^\|\|([\s\S]+?)\|\|/, (match, lexer) => ({
    tokens: inlineTokens(lexer, match[1] ?? ""),
  })),
  inlineRule("userMention", "<@", /^<@!?(\d+)>/, (match) => ({ id: match[1] })),
  inlineRule("roleMention", "<@&", /^<@&(\d+)>/, (match) => ({ id: match[1] })),
  inlineRule("channelMention", "<#", /^<#(\d+)>/, (match) => ({ id: match[1] })),
  inlineRule("slashCommand", "</", /^<\/([-_\p{L}\p{N} ]{1,100}):(\d+)>/u, (match) => ({
    name: match[1],
    id: match[2],
  })),
  inlineRule("customEmoji", /<a?:/, /^<(a?):(\w+):(\d+)>/, (match) => ({
    animated: match[1] === "a",
    name: match[2],
    id: match[3],
  })),
  inlineRule("timestamp", "<t:", /^<t:(-?\d+)(?::([tTdDfFR]))?>/, (match) => ({
    seconds: Number(match[1]),
    format: match[2] ?? "f",
  })),
  inlineRule("everyone", /@(everyone|here)/, /^@(everyone|here)\b/, (match) => ({
    name: match[1],
  })),
  {
    name: "subtext",
    level: "block",
    start: (src) => {
      const index = src.search(/(^|\n)-# /);
      return index < 0 ? undefined : index;
    },
    tokenizer(src) {
      const match = /^-# +([^\n]+)(?:\n|$)/.exec(src);
      if (match === null) return undefined;
      return { type: "subtext", raw: match[0], tokens: this.lexer.inlineTokens(match[1] ?? "") };
    },
  },
  {
    // `>>> ` 以降はすべて引用になる
    name: "multilineQuote",
    level: "block",
    start: (src) => {
      const index = src.search(/(^|\n)>>> /);
      return index < 0 ? undefined : index;
    },
    tokenizer(src) {
      const match = /^>>> ([\s\S]*)$/.exec(src);
      if (match === null) return undefined;
      return { type: "blockquote", raw: match[0], tokens: this.lexer.blockTokens(match[1] ?? "") };
    },
  },
];

const discordMarked = new Marked({
  gfm: true,
  // Discord では 1 つの改行がそのまま改行になる
  breaks: true,
  extensions: DISCORD_EXTENSIONS,
  tokenizer: {
    // Discord に無い書式は、標準の規則で読まずに文字のまま残す。
    // undefined を返すと一致しなかった扱いになる（false だと標準の規則に戻る）
    table: () => undefined,
    hr: () => undefined,
    lheading: () => undefined,
    def: () => undefined,
    html: () => undefined,
    tag: () => undefined,
    // インデントだけのコードブロックは Discord に無い
    code: () => undefined,
    // Discord の引用は `> ` で始まる行だけ（CommonMark のように続く行を引用に含めない）
    blockquote(src: string): Tokens.Blockquote | undefined {
      const match = /^(?:> ?[^\n]*(?:\n|$))+/.exec(src);
      if (match === null || src.startsWith(">>> ")) return undefined;
      const text = match[0].replace(/^> ?/gm, "").replace(/\n$/, "");
      return { type: "blockquote", raw: match[0], text, tokens: this.lexer.blockTokens(text) };
    },
    // 見出しは 3 段まで
    heading: (src: string): Tokens.Heading | false | undefined =>
      /^#{4,}/.test(src) ? undefined : false,
  },
});

/** Markdown の構文木のノード */
export interface MarkdownNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

/**
 * Discord の Markdown を構文木にする。
 */
export const parseDiscordMarkdown = (source: string): readonly MarkdownNode[] =>
  toNodes(discordMarked.lexer(source));

/**
 * marked のトークンを MarkdownNode の配列として読む。
 */
export const toNodes = (value: unknown): readonly MarkdownNode[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is MarkdownNode =>
          typeof item === "object" && item !== null && typeof item.type === "string",
      )
    : [];
