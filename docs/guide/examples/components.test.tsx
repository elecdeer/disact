import { renderView } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { Announcement, Escaping, Formatting, TodoList } from "./components.tsx";

describe("Announcement", () => {
  test("見出しとメンション・タイムスタンプを Markdown にする", async () => {
    const { screen } = await renderView(Announcement, {
      title: "メンテナンスのお知らせ",
      authorId: "100000000000000001",
      postedAt: 1_700_000_000_000,
    });

    expect(screen.texts()).toStrictEqual([
      "## メンテナンスのお知らせ",
      "<@100000000000000001> が <t:1700000000:R> に投稿",
    ]);
  });
});

describe("Formatting", () => {
  test("小文字のタグを Discord の Markdown にする", async () => {
    const { screen } = await renderView(Formatting, {});

    expect(screen.texts()).toStrictEqual([
      "**太字**・*斜体*・__下線__・~~取り消し線~~・`code`・||ネタバレ||\n- 項目 1\n- [リンク](https://example.com)\n-# 補足",
    ]);
  });
});

describe("Escaping", () => {
  test("文字列はエスケープし、mdText ではリテラル部分だけを Markdown にする", async () => {
    const { screen } = await renderView(Escaping, { name: "*ねこ*" });

    expect(screen.texts()).toStrictEqual([
      "\\*\\*\\*ねこ\\*\\*\\* さん",
      "**\\*ねこ\\*** さん",
      "> 引用",
    ]);
  });
});

describe("TodoList", () => {
  test("項目ごとにボタンを描画する", async () => {
    const { screen } = await renderView(TodoList, {
      todos: [
        { id: "a", title: "牛乳を買う" },
        { id: "b", title: "部屋を片付ける" },
      ],
    });

    expect(screen.texts()).toStrictEqual(["牛乳を買う", "部屋を片付ける"]);
  });
});
