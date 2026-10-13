import { describe, expect, test } from "vite-plus/test";
import { escapeMarkdown, isMarkdown, mdText, rawMarkdown } from "./markdown.ts";

describe("escapeMarkdown", () => {
  test.each([
    ["**太字**", "\\*\\*太字\\*\\*"],
    ["__下線__ ~~取り消し~~", "\\_\\_下線\\_\\_ \\~\\~取り消し\\~\\~"],
    ["`code` ||spoiler||", "\\`code\\` \\|\\|spoiler\\|\\|"],
    ["[link](https://example.com)", "\\[link\\](https://example.com)"],
    ["<@123> <t:0:R>", "\\<@123> \\<t:0:R>"],
    ["C:\\path", "C:\\\\path"],
  ])("行内の書式記号をエスケープする: %s", (input, expected) => {
    expect(escapeMarkdown(input)).toBe(expected);
  });

  test("行頭の見出し・引用・リスト・サブテキスト・番号付きリストをエスケープする", () => {
    const input = [
      "# 見出し",
      "> 引用",
      "- リスト",
      "-# サブテキスト",
      "  + 字下げ",
      "1. 番号",
    ].join("\n");

    expect(escapeMarkdown(input)).toBe(
      [
        "\\# 見出し",
        "\\> 引用",
        "\\- リスト",
        "\\-# サブテキスト",
        "  \\+ 字下げ",
        "1\\. 番号",
      ].join("\n"),
    );
  });

  test("atLineStart が false なら、先頭を行頭として扱わない", () => {
    expect([escapeMarkdown("-1", false), escapeMarkdown("-1\n- a", false)]).toStrictEqual([
      "-1",
      "-1\n\\- a",
    ]);
  });

  test("行の途中の # や - や数字のピリオドはそのまま残す", () => {
    expect(escapeMarkdown("issue #1 は 2026-10-12 に v1.2 で修正")).toBe(
      "issue #1 は 2026-10-12 に v1.2 で修正",
    );
  });
});

describe("mdText", () => {
  test("リテラル部分はそのまま、埋め込んだ値はエスケープする", () => {
    const name = "*evil*";

    const result = mdText`**${name}** さん (${42})`;

    expect(result.value).toBe("**\\*evil\\*** さん (42)");
  });

  test("行の途中に埋め込んだ値は、行頭の記号としてエスケープしない", () => {
    expect([mdText`残り ${-1}`.value, mdText`${"- a"}`.value]).toStrictEqual(["残り -1", "\\- a"]);
  });

  test("埋め込んだ MarkdownString はエスケープしない", () => {
    const inner = mdText`_${"a_b"}_`;

    const result = mdText`> ${inner}`;

    expect(result.value).toBe("> _a\\_b_");
  });
});

describe("rawMarkdown / isMarkdown", () => {
  test("rawMarkdown は文字列をそのまま MarkdownString にする", () => {
    const result = rawMarkdown("**そのまま**");

    expect({ isMarkdown: isMarkdown(result), value: result.value }).toStrictEqual({
      isMarkdown: true,
      value: "**そのまま**",
    });
  });

  test("通常の値は MarkdownString ではない", () => {
    expect([isMarkdown("text"), isMarkdown(null), isMarkdown({ value: "x" })]).toStrictEqual([
      false,
      false,
      false,
    ]);
  });
});
