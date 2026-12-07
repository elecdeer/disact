import { renderView, TEST_USER } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { Greeting, Notepad, Stepper, Themed } from "./state.tsx";

describe("Stepper", () => {
  test("押すたびに props の step だけ進む", async () => {
    const { screen, user } = await renderView(Stepper, { step: 2 });

    await user.click("進む");
    await user.click("進む");

    expect(screen.texts()).toStrictEqual(["4 回目"]);
  });
});

describe("Greeting", () => {
  test("名前を変えるまでは操作したユーザーの名前を出し、変えた名前は保存される", async () => {
    const { screen, user } = await renderView(Greeting, {});
    const before = screen.texts();

    await user.click("名前を「ねこ」にする");

    expect({ before, after: screen.texts() }).toStrictEqual({
      before: [`こんにちは、${TEST_USER.username} さん`],
      after: ["こんにちは、ねこ さん"],
    });
  });
});

describe("Notepad", () => {
  test("custom_id に収まらない量の state も store に保存できる", async () => {
    const { screen, user } = await renderView(Notepad, {});

    for (let i = 0; i < 30; i += 1) await user.click("追加");

    expect(screen.texts()[0]?.split("\n").length).toBe(30);
  });
});

describe("Themed", () => {
  test("Provider の値を子孫で読める", async () => {
    const { screen } = await renderView(Themed, {});

    expect(screen.texts()).toStrictEqual(["テーマ: dark"]);
  });
});
