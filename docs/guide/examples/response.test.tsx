import { renderView } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { Deploy, SlowCounter } from "./response.tsx";

describe("Deploy", () => {
  test("flush した時点の表示で応答し、処理が終わったら編集する", async () => {
    const { screen, user } = await renderView(Deploy, { durationMs: 20 });

    await user.click("デプロイ");
    const first = { text: screen.texts(), disabled: screen.getButton("デプロイ").disabled };
    const done = await screen.findByText("✅ 完了");

    expect({ first, done }).toStrictEqual({
      first: { text: ["⏳ デプロイ中…"], disabled: true },
      done: "✅ 完了",
    });
  });
});

describe("SlowCounter", () => {
  test("deferAfterMs を過ぎたら先に defer で応答し、終わったら編集する", async () => {
    const { screen, user } = await renderView(
      SlowCounter,
      { durationMs: 50 },
      { deferAfterMs: 10 },
    );

    await user.click("+1");
    const first = screen.texts();
    const after = await screen.findByText("1");

    expect({ first, after }).toStrictEqual({ first: ["0"], after: "1" });
  });
});
