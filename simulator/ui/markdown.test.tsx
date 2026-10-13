import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vite-plus/test";
import type { SimState } from "../src/shared/types.ts";
import { formatTimestamp, Markdown, refreshInterval } from "./markdown.tsx";

const STATE: SimState = {
  botUrl: "",
  publicKey: "",
  applicationId: "",
  users: [{ id: "100000000000000001", username: "tester", globalName: "テスター", roles: [] }],
  roles: [{ id: "700000000000000001", name: "管理者", color: 0 }],
  channels: [{ id: "600000000000000001", name: "general" }],
  commands: [],
  messages: [],
  modals: {},
  logs: [],
  interactions: {},
  latency: { interaction: { min: 0, max: 0 }, api: { min: 0, max: 0 } },
};

/**
 * Markdown を HTML にして、タグと本文だけを残す（クラスは見た目の都合で変わるため除く）。
 */
const html = (source: string): string =>
  renderToStaticMarkup(<Markdown source={source} state={STATE} />)
    .replace(/ (class|style|title)="[^"]*"/g, "")
    .replace(/^<div>|<\/div>$/g, "");

describe("Markdown", () => {
  test("強調・取り消し線・インラインコードを HTML の要素にする", () => {
    expect(html("**太字** *斜体* __下線__ ~~取消~~ `code`")).toBe(
      "<div><strong>太字</strong> <em>斜体</em> <u>下線</u> <s>取消</s> <code>code</code></div>",
    );
  });

  test("ユーザー・ロール・チャンネルのメンションを名前で表示する", () => {
    expect(html("<@100000000000000001> <@&700000000000000001> <#600000000000000001>")).toBe(
      "<div><span>@テスター</span> <span>@管理者</span> <span>#general</span></div>",
    );
  });

  test("下線・スポイラー・subtext など Discord 独自の書式を読む", () => {
    expect(html("__下線__ ||秘密||\n-# 注記")).toBe(
      '<div><u>下線</u> <button type="button">秘密</button></div><div>注記</div>',
    );
  });

  test("引用は > で始まる行だけで、>>> 以降はすべて引用にする", () => {
    expect([html("> 引用\n続き"), html(">>> 引用\n続き")]).toStrictEqual([
      "<div><div>引用</div></div><div>続き</div>",
      "<div><div>引用<br/>続き</div></div>",
    ]);
  });

  test("Discord に無い書式（4 段目の見出し・水平線・表）は文字のまま残す", () => {
    expect(html("#### 見出し\n---\n| a |")).toBe("<div>#### 見出し</div><div>---<br/>| a |</div>");
  });

  test("箇条書きを ul と ol にする", () => {
    expect(html("- a\n- b\n\n1. c")).toBe(
      '<ul><li>a</li><li>b</li></ul><ol start="1"><li>c</li></ol>',
    );
  });

  test("Bot の出力に含まれる HTML はそのまま文字として表示する", () => {
    expect(html("<script>alert(1)</script>")).toBe(
      "<div>&lt;script&gt;alert(1)&lt;/script&gt;</div>",
    );
  });
});

describe("formatTimestamp", () => {
  const now = Date.UTC(2026, 0, 1, 0, 0, 0);

  test("R は現在時刻からの相対時間にする", () => {
    expect([
      formatTimestamp(now / 1000 - 3 * 60 * 60, "R", now),
      formatTimestamp(now / 1000 + 2 * 24 * 60 * 60, "R", now),
    ]).toStrictEqual(["3 時間前", "明後日"]);
  });
});

describe("refreshInterval", () => {
  test("1 分以内なら 1 秒ごと、それより離れていれば 30 秒ごとに更新する", () => {
    const now = 1_700_000_000_000;

    expect([
      refreshInterval(now / 1000 + 30, now),
      refreshInterval(now / 1000 - 59, now),
      refreshInterval(now / 1000 - 3600, now),
    ]).toStrictEqual([1000, 1000, 30_000]);
  });
});
