import {
  createHost,
  expandSuspense,
  getHostDefinition,
  type HostNode,
  type MarkdownContext,
} from "../host.ts";
import type { MarkdownChildren, TextChildren } from "./types.ts";

// TextDisplay の中で使う書式。描画結果を Discord の Markdown の文字列にする。
// HTML に対応するものは小文字のタグ（<b> など）で、Discord 固有のものはコンポーネント（<Spoiler> など）で書く

/** 書式を包む要素の props */
export interface FormatProps {
  readonly children?: MarkdownChildren;
}

/** 文字どおりに表示する要素（コード）の props */
export interface CodeProps {
  readonly children?: TextChildren;
}

/**
 * 子を前後の記号で囲む、行の中の書式を作る。中身が空なら何も出力しない。
 */
const wrapper = (name: string, mark: string) =>
  createHost<FormatProps, never>({
    name,
    serialize: (node, context) => context.fail(node, `${name} は TextDisplay の中に置いてください`),
    markdown: (node, context) => {
      const inner = context.render(node.children, false);
      return inner === "" ? "" : `${mark}${inner}${mark}`;
    },
  });

/**
 * 行単位の書式の前後を改行する。行の途中に置かれたら、先に改行してから書く。
 */
const block = (context: MarkdownContext, content: string): string =>
  `${context.atLineStart ? "" : "\n"}${content}\n`;

/**
 * 行頭に記号を付ける、1 行だけの書式（見出し・subtext）を作る。
 */
const lineFormat = (name: string, prefix: string) =>
  createHost<FormatProps, never>({
    name,
    serialize: (node, context) => context.fail(node, `${name} は TextDisplay の中に置いてください`),
    markdown: (node, context) => {
      const inner = context.render(node.children, false);
      if (inner.includes("\n")) context.fail(node, `${name} の中で改行はできません`);
      return inner === "" ? "" : block(context, `${prefix}${inner}`);
    },
  });

/** 太字（`**`） */
export const Bold = wrapper("b", "**");
/** 斜体（`*`） */
export const Italic = wrapper("i", "*");
/** 下線（`__`） */
export const Underline = wrapper("u", "__");
/** 取り消し線（`~~`） */
export const Strikethrough = wrapper("s", "~~");
/** スポイラー（`||`）。押すまで中身が隠れる */
export const Spoiler = wrapper("Spoiler", "||");

/** 見出し（`#`） */
export const Heading1 = lineFormat("h1", "# ");
/** 見出し（`##`） */
export const Heading2 = lineFormat("h2", "## ");
/** 見出し（`###`） */
export const Heading3 = lineFormat("h3", "### ");
/** 小さく薄い文字の注記（`-#`） */
export const Subtext = lineFormat("Subtext", "-# ");

/** 改行 */
export const LineBreak = createHost<Record<string, never>, never>({
  name: "br",
  serialize: (node, context) => context.fail(node, "br は TextDisplay の中に置いてください"),
  markdown: () => "\n",
});

/** インラインのコード。中身は書式を解釈せず、文字どおりに表示する */
export const InlineCode = createHost<CodeProps, never>({
  name: "code",
  serialize: (node, context) => context.fail(node, "code は TextDisplay の中に置いてください"),
  markdown: (node, context) => {
    const text = context.text(node);
    if (text === "") return "";
    // Discord のインラインのコードはエスケープできないので、` を含むなら `` で囲む
    if (!text.includes("`")) return `\`${text}\``;
    if (!text.includes("``")) return `\`\` ${text} \`\``;
    return context.fail(node, "code の中に `` は書けません");
  },
});

export interface PreProps extends CodeProps {
  /** シンタックスハイライトの言語（js、ts、json など） */
  readonly lang?: string;
}

/** コードブロック。中身は書式を解釈せず、文字どおりに表示する */
export const CodeBlock = createHost<PreProps, never>({
  name: "pre",
  serialize: (node, context) => context.fail(node, "pre は TextDisplay の中に置いてください"),
  markdown: (node, context) => {
    const lang = node.props.lang ?? "";
    if (!/^[\w+#.-]*$/.test(lang))
      context.fail(node, `pre の言語に使えない文字があります: ${lang}`);
    const text = context.text(node).replace(/\n$/, "");
    if (text.includes("```")) context.fail(node, "pre の中に ``` は書けません");
    return block(context, `\`\`\`${lang}\n${text}\n\`\`\``);
  },
});

/** 引用（`>`）。中身の各行の先頭に付ける */
export const Blockquote = createHost<FormatProps, never>({
  name: "blockquote",
  serialize: (node, context) =>
    context.fail(node, "blockquote は TextDisplay の中に置いてください"),
  markdown: (node, context) => {
    const inner = context.render(node.children, true).replace(/\n+$/, "");
    if (inner === "") return "";
    const quoted = inner
      .split("\n")
      .map((line) => (line === "" ? ">" : `> ${line}`))
      .join("\n");
    return block(context, quoted);
  },
});

/** リストの項目。ul か ol の中に置く */
export const ListItem = createHost<FormatProps, never>({
  name: "li",
  serialize: (node, context) => context.fail(node, "li は ul か ol の中に置いてください"),
  markdown: (node, context) => context.fail(node, "li は ul か ol の中に置いてください"),
});

export interface OrderedListProps extends FormatProps {
  /** 最初の番号。省略時は 1 */
  readonly start?: number;
}

/**
 * リストを書き出す。項目が複数行になるときは、2 行目以降を記号の幅だけ字下げする（入れ子のリストなど）。
 */
const writeList = (
  node: HostNode,
  context: MarkdownContext,
  marker: (index: number) => string,
): string => {
  const listItem = getHostDefinition(ListItem);
  const items = expandSuspense(node.children).filter(
    (child) => child.kind === "host" || child.value.trim() !== "",
  );
  const lines = items.map((item, index) => {
    if (item.kind !== "host" || item.definition !== listItem) {
      return context.fail(node, `${node.definition.name} の子には li だけを置けます`);
    }
    const prefix = marker(index);
    const [first = "", ...rest] = context
      .render(item.children, false)
      .replace(/\n+$/, "")
      .split("\n");
    const indent = " ".repeat(prefix.length);
    return [prefix + first, ...rest.map((line) => (line === "" ? "" : indent + line))].join("\n");
  });
  return lines.length === 0 ? "" : block(context, lines.join("\n"));
};

/** 箇条書きのリスト（`-`） */
export const UnorderedList = createHost<FormatProps, never>({
  name: "ul",
  serialize: (node, context) => context.fail(node, "ul は TextDisplay の中に置いてください"),
  markdown: (node, context) => writeList(node, context, () => "- "),
});

/** 番号付きのリスト（`1.`） */
export const OrderedList = createHost<OrderedListProps, never>({
  name: "ol",
  serialize: (node, context) => context.fail(node, "ol は TextDisplay の中に置いてください"),
  markdown: (node, context) => {
    const start = node.props.start ?? 1;
    if (!Number.isInteger(start) || start < 0) {
      context.fail(node, `ol の start は 0 以上の整数にしてください: ${start}`);
    }
    return writeList(node, context, (index) => `${start + index}. `);
  },
});

export interface AnchorProps extends FormatProps {
  /** リンク先。http か https の URL */
  readonly href: string;
}

/** 名前付きのリンク（`[文字](URL)`）。中身が空なら URL をそのまま表示する */
export const Anchor = createHost<AnchorProps, never>({
  name: "a",
  serialize: (node, context) => context.fail(node, "a は TextDisplay の中に置いてください"),
  markdown: (node, context) => {
    const { href } = node.props;
    if (!/^https?:\/\/\S+$/.test(href)) {
      context.fail(node, `a の href は http か https の URL にしてください: ${href}`);
    }
    // URL の中の括弧は、Markdown のリンクの終わりと区別できないのでエンコードする
    const url = href.replaceAll("(", "%28").replaceAll(")", "%29");
    const inner = context.render(node.children, false);
    return inner === "" ? url : `[${inner}](${url})`;
  },
});

const SNOWFLAKE = /^\d{1,20}$/;

export type MentionProps =
  | { readonly user: string; readonly role?: never; readonly channel?: never }
  | { readonly role: string; readonly user?: never; readonly channel?: never }
  | { readonly channel: string; readonly user?: never; readonly role?: never };

/** ユーザー・ロール・チャンネルへのメンション。ID を 1 つだけ指定する */
export const Mention = createHost<MentionProps, never>({
  name: "Mention",
  serialize: (node, context) => context.fail(node, "Mention は TextDisplay の中に置いてください"),
  markdown: (node, context) => {
    const { user, role, channel } = node.props;
    const [kind, id] =
      user !== undefined
        ? ["@", user]
        : role !== undefined
          ? ["@&", role]
          : channel !== undefined
            ? ["#", channel]
            : context.fail(node, "Mention には user・role・channel のどれかを指定してください");
    if (!SNOWFLAKE.test(id)) context.fail(node, `Mention の ID が不正です: ${id}`);
    return `<${kind}${id}>`;
  },
});

/** タイムスタンプの表示形式（t: 時刻、T: 秒まで、d: 日付、D: 長い日付、f: 日時、F: 曜日つき、R: 相対時間） */
export type TimestampFormat = "t" | "T" | "d" | "D" | "f" | "F" | "R";

export interface TimestampProps {
  /** 日時。数値ならミリ秒（Date.now() と同じ） */
  readonly date: Date | number;
  /** 表示形式。省略時は Discord の既定（f） */
  readonly format?: TimestampFormat;
}

/** 見る人のタイムゾーンと言語で表示される日時（`<t:秒:形式>`） */
export const Timestamp = createHost<TimestampProps, never>({
  name: "Timestamp",
  serialize: (node, context) => context.fail(node, "Timestamp は TextDisplay の中に置いてください"),
  markdown: (node, context) => {
    const { date, format } = node.props;
    const ms = typeof date === "number" ? date : date.getTime();
    if (!Number.isFinite(ms)) context.fail(node, "Timestamp の date が不正です");
    const seconds = Math.floor(ms / 1000);
    return format === undefined ? `<t:${seconds}>` : `<t:${seconds}:${format}>`;
  },
});

export interface CustomEmojiProps {
  readonly id: string;
  readonly name: string;
  readonly animated?: boolean;
}

/** サーバーのカスタム絵文字（`<:名前:ID>`） */
export const CustomEmoji = createHost<CustomEmojiProps, never>({
  name: "CustomEmoji",
  serialize: (node, context) =>
    context.fail(node, "CustomEmoji は TextDisplay の中に置いてください"),
  markdown: (node, context) => {
    const { id, name, animated } = node.props;
    if (!SNOWFLAKE.test(id)) context.fail(node, `CustomEmoji の ID が不正です: ${id}`);
    if (!/^\w{2,32}$/.test(name)) context.fail(node, `CustomEmoji の名前が不正です: ${name}`);
    return `<${animated === true ? "a" : ""}:${name}:${id}>`;
  },
});

/**
 * 小文字のタグで書ける書式。JSX ランタイムがタグ名からコンポーネントに置き換える。
 */
export const intrinsicElements = {
  b: Bold,
  i: Italic,
  u: Underline,
  s: Strikethrough,
  code: InlineCode,
  pre: CodeBlock,
  a: Anchor,
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
  blockquote: Blockquote,
  ul: UnorderedList,
  ol: OrderedList,
  li: ListItem,
  br: LineBreak,
} as const;

export type IntrinsicElementName = keyof typeof intrinsicElements;
