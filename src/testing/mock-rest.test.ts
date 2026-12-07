import { describe, expect, test } from "vite-plus/test";
import { createMockRest } from "./mock-rest.ts";

const API = "https://discord.com/api/v10";

/**
 * JSON の body でリクエストを送る。
 */
const send = (
  rest: ReturnType<typeof createMockRest>,
  method: string,
  path: string,
  body?: unknown,
) =>
  rest.fetch(`${API}${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe("createMockRest", () => {
  test("handler を省略して登録した token でも、callback と webhook を受け付ける", async () => {
    const rest = createMockRest();
    rest.register("token");

    const statuses = [
      (
        await send(rest, "POST", "/interactions/1/token/callback", {
          type: 4,
          data: { content: "a" },
        })
      ).status,
      (await send(rest, "PATCH", "/webhooks/2/token/messages/@original", { content: "b" })).status,
      (await send(rest, "POST", "/webhooks/2/token", { content: "c" })).status,
    ];

    expect(statuses).toStrictEqual([204, 200, 200]);
  });

  test("getOriginal を省略すると、callback のメッセージに編集を重ねたものを返す", async () => {
    const rest = createMockRest();
    rest.register("token");
    await send(rest, "POST", "/interactions/1/token/callback", {
      type: 4,
      data: { content: "最初", flags: 64 },
    });
    await send(rest, "PATCH", "/webhooks/2/token/messages/@original", { content: "編集後" });

    const original = await (await send(rest, "GET", "/webhooks/2/token/messages/@original")).json();

    expect(original).toStrictEqual({ content: "編集後", flags: 64 });
  });

  test("登録していない token には 404 を返す", async () => {
    const rest = createMockRest();

    const status = (await send(rest, "POST", "/interactions/1/missing/callback", { type: 1 }))
      .status;

    expect(status).toBe(404);
  });
});
