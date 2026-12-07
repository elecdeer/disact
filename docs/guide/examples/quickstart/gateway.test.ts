import type { InteractionResponse } from "disact";
import { createCommandInteraction, createMockRest } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { createCounterGateway } from "./gateway.ts";

describe("createCounterGateway", () => {
  test("コマンドの応答を callback エンドポイントに送る", async () => {
    const rest = createMockRest();
    const responses: InteractionResponse[] = [];
    rest.register("gateway-token", {
      editOriginal: () => {},
      followup: () => {},
      getOriginal: () => ({}),
      callback: (response) => responses.push(response),
    });
    const gateway = createCounterGateway({ fetch: rest.fetch });

    const result = await gateway.handle(
      createCommandInteraction({ name: "counter", token: "gateway-token" }),
    );
    await gateway.drain();

    expect({ result, types: responses.map((response) => response.type) }).toStrictEqual({
      result: "responded",
      types: [4],
    });
  });

  test("登録していないコマンドは処理しない", async () => {
    const gateway = createCounterGateway();

    const result = await gateway.handle(createCommandInteraction({ name: "unknown" }));

    expect(result).toBe("unhandled");
  });
});
