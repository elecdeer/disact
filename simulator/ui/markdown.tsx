import { Fragment, type ReactNode, useEffect, useState } from "react";
import type { SimState } from "../src/shared/types.ts";
import { type MarkdownNode, parseDiscordMarkdown, toNodes } from "./discord-markdown.ts";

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
 * 相対時刻を更新する間隔。1 分以内は秒単位で変わるので 1 秒ごと、それ以外は 30 秒ごとにする。
 */
export const refreshInterval = (seconds: number, now: number): number =>
  Math.abs(seconds - now / 1000) < 60 ? 1000 : 30_000;

/**
 * `<t:秒:形式>` のタイムスタンプ。相対時刻（R）は、時間の経過に合わせて表示を更新する。
 */
const Timestamp = (props: { seconds: number; format: string }): ReactNode => {
  const [now, setNow] = useState(() => Date.now());
  const relative = props.format === "R";
  useEffect(() => {
    if (!relative) return;
    const timer = setTimeout(() => setNow(Date.now()), refreshInterval(props.seconds, now));
    return () => clearTimeout(timer);
  }, [relative, props.seconds, now]);
  return (
    <span
      className="rounded-sm bg-surface-darker/60 px-0.5"
      title={new Date(props.seconds * 1000).toLocaleString("ja-JP")}
    >
      {formatTimestamp(props.seconds, props.format, now)}
    </span>
  );
};

/**
 * スポイラー。押すと中身を表示する。
 */
const Spoiler = (props: { children: ReactNode }): ReactNode => {
  const [revealed, setRevealed] = useState(false);
  return revealed ? (
    <span className="rounded-sm bg-surface-darker/40">{props.children}</span>
  ) : (
    <button
      type="button"
      className="cursor-pointer rounded-sm bg-surface-darker text-transparent select-none hover:bg-surface-darker/80"
      title="スポイラーを表示"
      onClick={() => setRevealed(true)}
    >
      {props.children}
    </button>
  );
};

/**
 * 構文木のノードを描画する。
 */
const renderNode = (node: MarkdownNode, state: SimState): ReactNode => {
  const children = (): ReactNode => renderNodes(toNodes(node.tokens), state);
  switch (node.type) {
    case "paragraph":
      return <div>{children()}</div>;
    case "text":
      // リストの項目の中の text は、さらに行内の書式を持つ
      return Array.isArray(node.tokens) ? children() : str(node.text);
    case "escape":
      return str(node.text);
    case "space":
      return null;
    case "br":
      return <br />;
    case "strong":
      return <strong>{children()}</strong>;
    case "em":
      return <em>{children()}</em>;
    case "underline":
      return <u>{children()}</u>;
    case "del":
      return <s>{children()}</s>;
    case "spoiler":
      return <Spoiler>{children()}</Spoiler>;
    case "codespan":
      return (
        <code className="rounded-sm bg-surface-darker px-1 font-mono text-[0.85em]">
          {str(node.text)}
        </code>
      );
    case "code":
      return (
        <pre className="my-1 overflow-x-auto rounded border border-surface-darker bg-surface-dark p-2 font-mono text-[0.85em]">
          {str(node.text)}
        </pre>
      );
    case "blockquote":
      return <div className="my-0.5 border-l-4 border-secondary pl-3">{children()}</div>;
    case "heading": {
      const size = node.depth === 1 ? "text-2xl" : node.depth === 2 ? "text-xl" : "text-base";
      return <div className={`mt-2 mb-1 font-bold ${size}`}>{children()}</div>;
    }
    case "subtext":
      return <div className="text-xs text-muted">{children()}</div>;
    case "list": {
      const items = toNodes(node.items).map((item, index) => (
        // 項目の並びは変わらないので、位置を key にする
        <li key={index}>{renderNodes(toNodes(item.tokens), state)}</li>
      ));
      return node.ordered === true ? (
        <ol className="list-decimal pl-6" start={typeof node.start === "number" ? node.start : 1}>
          {items}
        </ol>
      ) : (
        <ul className="list-disc pl-6">{items}</ul>
      );
    }
    case "link":
      return (
        <a
          className="text-[#00a8fc] hover:underline"
          href={str(node.href)}
          target="_blank"
          rel="noreferrer"
        >
          {children()}
        </a>
      );
    case "userMention": {
      const user = state.users.find((item) => item.id === node.id);
      return <span className={MENTION}>@{user?.globalName ?? str(node.id)}</span>;
    }
    case "roleMention": {
      const role = state.roles.find((item) => item.id === node.id);
      return <span className={MENTION}>@{role?.name ?? str(node.id)}</span>;
    }
    case "channelMention": {
      const channel = state.channels.find((item) => item.id === node.id);
      return <span className={MENTION}>#{channel?.name ?? str(node.id)}</span>;
    }
    case "everyone":
      return <span className={MENTION}>@{str(node.name)}</span>;
    case "slashCommand":
      return <span className={MENTION}>/{str(node.name)}</span>;
    case "customEmoji":
      return (
        <img
          className="inline-block size-[1.375em] align-bottom"
          src={`https://cdn.discordapp.com/emojis/${str(node.id)}.${node.animated === true ? "gif" : "webp"}?size=48`}
          alt={`:${str(node.name)}:`}
          title={`:${str(node.name)}:`}
        />
      );
    case "timestamp": {
      const seconds = typeof node.seconds === "number" ? node.seconds : 0;
      return <Timestamp seconds={seconds} format={str(node.format)} />;
    }
    default:
      // 対応していない書式は、元の文字のまま出す
      return str(node.raw);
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
    {renderNodes(parseDiscordMarkdown(props.source), props.state)}
  </div>
);
