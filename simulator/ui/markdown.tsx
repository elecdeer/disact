import { rulesExtended, SimpleMarkdown } from "discord-markdown-parser";
import { Fragment, type ReactNode } from "react";
import type { SimState } from "../src/shared/types.ts";

/** Markdown の構文木のノード */
interface MarkdownNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

/**
 * 行頭の箇条書き（`- ` `* ` `1. `）。discord-markdown-parser は行内のパーサーなので、
 * 標準の list のルール（ブロック用）は使えず、subtext と同じやり方で行単位に読む。
 * 見出しと subtext のルールは直前のキャプチャの最後のグループが改行かで行頭を判定するので、改行を最後のグループにする。
 */
const listRule = {
  order: (rulesExtended.subtext?.order ?? 0) - 0.1,
  // 第 3 引数は直前に読んだ文字列。最初は空文字列になる
  match: (source: string, _state: object, prevCapture: string) =>
    prevCapture === "" || prevCapture.endsWith("\n")
      ? /^ *([-*]|\d+\.) +([^\n]+?)(\n|$)/.exec(source)
      : null,
  parse: (
    capture: readonly string[],
    parse: (source: string, state: object) => unknown,
    state: object,
  ) => ({ marker: capture[1], content: parse(capture[2] ?? "", state) }),
};

// Bot のメッセージでは名前付きのリンクも使えるので、extended のルールを使う
const parser = SimpleMarkdown.parserFor({ ...rulesExtended, list: listRule });

/**
 * Discord の Markdown を構文木にする。
 */
export const parseMarkdown = (source: string): readonly MarkdownNode[] =>
  toNodes(parser(source, { inline: true }));

/**
 * パーサーの出力を MarkdownNode の配列として読む。
 */
const toNodes = (value: unknown): readonly MarkdownNode[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is MarkdownNode =>
          typeof item === "object" && item !== null && typeof item.type === "string",
      )
    : [];

const str = (value: unknown): string => (typeof value === "string" ? value : "");

const TIME_FORMATS: Readonly<Record<string, Intl.DateTimeFormatOptions>> = {
  t: { timeStyle: "short" },
  T: { timeStyle: "medium" },
  d: { dateStyle: "short" },
  D: { dateStyle: "long" },
  f: { dateStyle: "long", timeStyle: "short" },
  F: { dateStyle: "full", timeStyle: "short" },
};

type RelativeUnit = readonly [unit: Intl.RelativeTimeFormatUnit, seconds: number];

const SECOND: RelativeUnit = ["second", 1];
const RELATIVE_UNITS: readonly RelativeUnit[] = [
  ["year", 365 * 24 * 60 * 60],
  ["month", 30 * 24 * 60 * 60],
  ["day", 24 * 60 * 60],
  ["hour", 60 * 60],
  ["minute", 60],
  SECOND,
];

/**
 * `<t:秒:形式>` を Discord と同じ形式の日時にする。
 */
export const formatTimestamp = (seconds: number, format: string, now = Date.now()): string => {
  if (format === "R") {
    const diff = seconds - Math.floor(now / 1000);
    const [unit, size] =
      RELATIVE_UNITS.find(([, unitSeconds]) => Math.abs(diff) >= unitSeconds) ?? SECOND;
    return new Intl.RelativeTimeFormat("ja-JP", { numeric: "auto" }).format(
      Math.round(diff / size),
      unit,
    );
  }
  return new Intl.DateTimeFormat("ja-JP", TIME_FORMATS[format] ?? TIME_FORMATS.f).format(
    seconds * 1000,
  );
};

const MENTION = "rounded-sm bg-mention px-0.5 font-medium text-[#c9cdfb]";

/**
 * 構文木のノードを描画する。
 */
const renderNode = (node: MarkdownNode, state: SimState): ReactNode => {
  const children = (): ReactNode => renderNodes(toNodes(node.content), state);
  switch (node.type) {
    case "text":
      return str(node.content);
    case "br":
      return <br />;
    case "strong":
      return <strong>{children()}</strong>;
    case "em":
      return <em>{children()}</em>;
    case "underline":
      return <u>{children()}</u>;
    case "strikethrough":
      return <s>{children()}</s>;
    case "spoiler":
      return (
        <span className="rounded-sm bg-surface-darker text-transparent transition-colors hover:bg-surface-darker/40 hover:text-inherit">
          {children()}
        </span>
      );
    case "inlineCode":
      return (
        <code className="rounded-sm bg-surface-darker px-1 font-mono text-[0.85em]">
          {str(node.content)}
        </code>
      );
    case "codeBlock":
      return (
        <pre className="my-1 overflow-x-auto rounded border border-surface-darker bg-surface-dark p-2 font-mono text-[0.85em]">
          {str(node.content)}
        </pre>
      );
    case "blockQuote":
      return <div className="border-l-4 border-secondary pl-3">{children()}</div>;
    case "heading": {
      const size = node.level === 1 ? "text-2xl" : node.level === 2 ? "text-xl" : "text-base";
      return <div className={`my-1 font-bold ${size}`}>{children()}</div>;
    }
    case "subtext":
      return <div className="text-xs text-muted">{children()}</div>;
    case "list":
      return (
        <div className="flex gap-2 pl-1">
          <span className="text-muted">
            {/^\d/.test(str(node.marker)) ? str(node.marker) : "•"}
          </span>
          <span>{children()}</span>
        </div>
      );
    case "link":
    case "url":
    case "autolink":
      return (
        <a
          className="text-[#00a8fc] hover:underline"
          href={str(node.target)}
          target="_blank"
          rel="noreferrer"
        >
          {children()}
        </a>
      );
    case "user": {
      const user = state.users.find((item) => item.id === node.id);
      return <span className={MENTION}>@{user?.globalName ?? str(node.id)}</span>;
    }
    case "role": {
      const role = state.roles.find((item) => item.id === node.id);
      return <span className={MENTION}>@{role?.name ?? str(node.id)}</span>;
    }
    case "channel": {
      const channel = state.channels.find((item) => item.id === node.id);
      return <span className={MENTION}>#{channel?.name ?? str(node.id)}</span>;
    }
    case "everyone":
      return <span className={MENTION}>@everyone</span>;
    case "here":
      return <span className={MENTION}>@here</span>;
    case "slashCommand":
      return <span className={MENTION}>/{str(node.fullName)}</span>;
    case "guildNavigation":
      return <span className={MENTION}>{str(node.navigation)}</span>;
    case "emoji":
      return (
        <img
          className="inline-block size-[1.375em] align-bottom"
          src={`https://cdn.discordapp.com/emojis/${str(node.id)}.${node.animated === true ? "gif" : "webp"}?size=48`}
          alt={`:${str(node.name)}:`}
          title={`:${str(node.name)}:`}
        />
      );
    case "twemoji":
      return str(node.name);
    case "timestamp": {
      const seconds = Number(node.timestamp);
      const date = new Date(seconds * 1000);
      return (
        <span
          className="rounded-sm bg-surface-darker/60 px-0.5"
          title={date.toLocaleString("ja-JP")}
        >
          {formatTimestamp(seconds, str(node.format))}
        </span>
      );
    }
    default:
      return Array.isArray(node.content) ? children() : str(node.content);
  }
};

/**
 * ノードの並びを描画する。
 */
const renderNodes = (nodes: readonly MarkdownNode[], state: SimState): ReactNode =>
  nodes.map((node, index) => (
    // 構文木のノードには安定した ID が無く、並びも変わらないので位置を key にする
    <Fragment key={index}>{renderNode(node, state)}</Fragment>
  ));

/**
 * Discord の Markdown のテキスト。
 */
export const Markdown = (props: { source: string; state: SimState }): ReactNode => (
  <div className="leading-[1.375] break-words whitespace-pre-wrap">
    {renderNodes(parseMarkdown(props.source), props.state)}
  </div>
);
