import { describe, expect, test } from "vite-plus/test";
import { createCommandInteraction, TEST_USER } from "../testing/index.ts";
import { createCommandOptions } from "./command-options.ts";

const OTHER_USER = { ...TEST_USER, id: "100000000000000002", username: "other" };

describe("createCommandOptions", () => {
  test("値を持つオプションを型ごとに読む", () => {
    const options = createCommandOptions(
      createCommandInteraction({
        name: "demo",
        options: [
          { name: "text", type: 3, value: "こんにちは" },
          { name: "count", type: 4, value: 3 },
          { name: "ratio", type: 10, value: 0.5 },
          { name: "loud", type: 5, value: true },
        ],
      }),
    );

    expect([
      options.string("text"),
      options.integer("count"),
      options.number("ratio"),
      options.boolean("loud"),
    ]).toStrictEqual(["こんにちは", 3, 0.5, true]);
  });

  test("指定されなかったオプションは undefined を返す", () => {
    const options = createCommandOptions(createCommandInteraction({ name: "demo" }));

    expect([options.integer("count"), options.user("target"), options.subcommand()]).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  test("型が違うオプションは例外にする", () => {
    const options = createCommandOptions(
      createCommandInteraction({ name: "demo", options: [{ name: "count", type: 3, value: "3" }] }),
    );

    expect(() => options.integer("count")).toThrowError(
      "コマンド「demo」のオプション「count」は integer ではありません（type 3）",
    );
  });

  test("user のオプションは、解決済みのユーザーとメンバーの情報にする", () => {
    const options = createCommandOptions(
      createCommandInteraction({
        name: "demo",
        options: [{ name: "target", type: 6, value: OTHER_USER.id }],
        resolved: { users: { [OTHER_USER.id]: OTHER_USER } },
      }),
    );

    expect(options.user("target")).toStrictEqual({ user: OTHER_USER, member: undefined });
  });

  test("サブコマンドとグループの名前を読み、その中のオプションも読める", () => {
    const options = createCommandOptions(
      createCommandInteraction({
        name: "config",
        options: [
          {
            name: "notify",
            type: 2,
            options: [
              { name: "set", type: 1, options: [{ name: "enabled", type: 5, value: false }] },
            ],
          },
        ],
      }),
    );

    expect({
      group: options.subcommandGroup(),
      subcommand: options.subcommand(),
      enabled: options.boolean("enabled"),
    }).toStrictEqual({ group: "notify", subcommand: "set", enabled: false });
  });
});
