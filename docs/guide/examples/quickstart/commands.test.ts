import { createDisact, createGatewayHandler, type InteractionResponse } from "disact";
import {
  type CommandInteractionInit,
  createCommandInteraction,
  createMockRest,
} from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { commands } from "./commands.ts";
import { Counter } from "./counter.tsx";

/**
 * コマンドを実行し、最初の応答を返す。
 */
const run = async (
  name: string,
  options?: CommandInteractionInit["options"],
): Promise<InteractionResponse | undefined> => {
  const rest = createMockRest();
  let response: InteractionResponse | undefined;
  rest.register("token", {
    editOriginal: () => {},
    followup: () => {},
    getOriginal: () => ({}),
    callback: (sent) => {
      response = sent;
    },
  });
  const app = createDisact({ views: [Counter], rest: { fetch: rest.fetch } });
  const gateway = createGatewayHandler(app, { commands });
  await gateway.handle(createCommandInteraction({ name, token: "token", options }));
  return response;
};

describe("commands", () => {
  test("オプションが無ければ 0 から数える", async () => {
    const response = await run("counter");

    expect(JSON.stringify(response)).toContain("現在の値: 0");
  });

  test("initial オプションの値から数える", async () => {
    const response = await run("counter", [{ name: "initial", type: 4, value: 5 }]);

    expect(JSON.stringify(response)).toContain("現在の値: 5");
  });

  test("secret の返信は本人にだけ見せる", async () => {
    const response = await run("secret");

    expect(response?.type === 4 && ((response.data?.flags ?? 0) & 64) !== 0).toBe(true);
  });
});
