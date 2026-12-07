import { renderCommand } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { commands } from "./commands.ts";
import { Counter } from "./counter.tsx";

describe("commands", () => {
  test("オプションが無ければ 0 から数える", async () => {
    const { screen } = await renderCommand("counter", { views: [Counter], commands });

    expect(screen.getByText(/^現在の値/)).toBe("現在の値: 0");
  });

  test("initial オプションの値から数え、返信のボタンも操作できる", async () => {
    const { screen, user } = await renderCommand("counter", {
      views: [Counter],
      commands,
      options: [{ name: "initial", type: 4, value: 5 }],
    });

    await user.click("+1");

    expect(screen.getByText(/^現在の値/)).toBe("現在の値: 6");
  });

  test("secret の返信は本人にだけ見せる", async () => {
    const { screen } = await renderCommand("secret", { views: [Counter], commands });

    expect((screen.message.flags & 64) !== 0).toBe(true);
  });
});
