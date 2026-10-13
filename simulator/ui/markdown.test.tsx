import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vite-plus/test";
import type { SimState } from "../src/shared/types.ts";
import { formatTimestamp, Markdown, parseMarkdown } from "./markdown.tsx";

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
      "<strong>太字</strong> <em>斜体</em> <u>下線</u> <s>取消</s> <code>code</code>",
    );
  });

  test("ユーザー・ロール・チャンネルのメンションを名前で表示する", () => {
    expect(html("<@100000000000000001> <@&700000000000000001> <#600000000000000001>")).toBe(
      "<span>@テスター</span> <span>@管理者</span> <span>#general</span>",
    );
  });

  test("Bot の出力に含まれる HTML はそのまま文字として表示する", () => {
    expect(html("<script>alert(1)</script>")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("parseMarkdown", () => {
  test("行頭の箇条書きを読み、続く行の見出しや subtext も読める", () => {
    const nodes = parseMarkdown("- a\n1. b\n-# 注記\n## 見出し");

    expect(nodes.map((node) => [node.type, node.marker ?? node.level])).toStrictEqual([
      ["list", "-"],
      ["list", "1."],
      ["subtext", undefined],
      ["heading", 2],
    ]);
  });

  test("行の途中の - は箇条書きにしない", () => {
    expect(parseMarkdown("a - b").some((node) => node.type === "list")).toBe(false);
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
