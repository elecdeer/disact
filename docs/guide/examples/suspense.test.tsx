import { renderView } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { defineView } from "disact";
import { Leaderboard, QuickRanking } from "./suspense.tsx";

describe("Leaderboard", () => {
  test("期限に間に合えば、fallback を出さずに中身で応答する", async () => {
    const { screen } = await renderView(Leaderboard, { delayMs: 5 });

    expect(screen.texts()).toStrictEqual(["## ランキング", "1 位: Alice\n2 位: Bob\n3 位: Carol"]);
  });

  test("期限に間に合わなければ fallback で応答し、取得できたら差し替える", async () => {
    // deferAfterMs を短くして、操作への応答での Suspense の締め切り（deferAfterMs - 500 ミリ秒）を早める
    const { screen, user } = await renderView(Leaderboard, { delayMs: 100 }, { deferAfterMs: 550 });

    await user.click("次へ");
    const first = screen.texts();
    const loaded = await screen.findByText(/^4 位/);

    expect({ first, loaded }).toStrictEqual({
      first: ["## ランキング", "読み込み中…"],
      loaded: "4 位: Alice\n5 位: Bob\n6 位: Carol",
    });
  });

  test("取得に失敗したら ErrorBoundary の fallback を表示する", async () => {
    const { screen, user } = await renderView(Leaderboard, { delayMs: 5 });

    await user.click("前へ");

    expect(screen.texts()[1]).toBe("取得できませんでした: Error: ページが不正です");
  });
});

describe("QuickRanking", () => {
  test("timeout を過ぎたら fallback で応答し、取得できたら差し替える", async () => {
    const Quick = defineView("quick", () => <QuickRanking delayMs={400} />);
    const { screen } = await renderView(Quick, {});
    const first = screen.texts();

    const loaded = await screen.findByText(/^1 位/);

    expect({ first, loaded }).toStrictEqual({
      first: ["読み込み中…"],
      loaded: "1 位: Alice\n2 位: Bob\n3 位: Carol",
    });
  });
});
