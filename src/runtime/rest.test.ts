import { describe, expect, test, vi } from "vite-plus/test";
import { createBackgroundTasks } from "./background.ts";
import { createInteractionWebhook, DiscordApiError, sendInteractionCallback } from "./rest.ts";

/**
 * fetch に渡された URL を文字列にする。
 */
const urlOf = (input: string | URL | Request): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/**
 * 呼び出しを記録し、順に responses を返す fetch を作る。
 */
const createFetch = (responses: readonly Response[]) => {
  const calls: { url: string; method: string | undefined; body: unknown }[] = [];
  let index = 0;
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: urlOf(input),
      method: init?.method,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const response = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return response?.clone() ?? new Response(null, { status: 204 });
  });
  return { fetch: fetchMock, calls };
};

describe("createInteractionWebhook", () => {
  test("元のメッセージの編集と追加のメッセージを webhook に送る", async () => {
    const { fetch, calls } = createFetch([new Response(null, { status: 204 })]);
    const webhook = createInteractionWebhook("app", "token", { fetch });

    await webhook.editOriginal({ content: "edit" });
    await webhook.followup({ content: "followup" });

    expect(calls).toStrictEqual([
      {
        url: "https://discord.com/api/v10/webhooks/app/token/messages/@original",
        method: "PATCH",
        body: { content: "edit" },
      },
      {
        url: "https://discord.com/api/v10/webhooks/app/token",
        method: "POST",
        body: { content: "followup" },
      },
    ]);
  });

  test("元のメッセージを body の無い GET で取得する", async () => {
    const { fetch, calls } = createFetch([Response.json({ id: "1", components: [] })]);
    const webhook = createInteractionWebhook("app", "token", { fetch });

    const message = await webhook.getOriginal();

    expect({ message, calls }).toStrictEqual({
      message: { id: "1", components: [] },
      calls: [
        {
          url: "https://discord.com/api/v10/webhooks/app/token/messages/@original",
          method: "GET",
          body: undefined,
        },
      ],
    });
  });

  test("429 なら retry_after だけ待って再試行する", async () => {
    const sleep = vi.fn(async () => {});
    const { fetch, calls } = createFetch([
      Response.json({ retry_after: 1.5 }, { status: 429 }),
      new Response(null, { status: 204 }),
    ]);
    const webhook = createInteractionWebhook("app", "token", { fetch, sleep });

    await webhook.editOriginal({ content: "x" });

    expect({ calls: calls.length, sleep: sleep.mock.calls }).toStrictEqual({
      calls: 2,
      sleep: [[1500]],
    });
  });

  test("再試行の上限を超えたり 429 以外のエラーなら DiscordApiError を投げる", async () => {
    const { fetch } = createFetch([new Response("not found", { status: 404 })]);
    const webhook = createInteractionWebhook("app", "token", { fetch });

    await expect(webhook.editOriginal({ content: "x" })).rejects.toThrowError(
      new DiscordApiError("PATCH", "/webhooks/app/token/messages/@original", 404, "not found"),
    );
  });
});

describe("sendInteractionCallback", () => {
  test("interaction の callback エンドポイントに応答を送る", async () => {
    const { fetch, calls } = createFetch([new Response(null, { status: 204 })]);

    await sendInteractionCallback({ id: "1", token: "t" }, { type: 6 }, { fetch });

    expect(calls).toStrictEqual([
      {
        url: "https://discord.com/api/v10/interactions/1/t/callback",
        method: "POST",
        body: { type: 6 },
      },
    ]);
  });
});

describe("createBackgroundTasks", () => {
  test("登録した処理がすべて終わるまで drain で待ち、失敗は onError に渡す", async () => {
    const onError = vi.fn();
    const tasks = createBackgroundTasks(onError);
    const gate = Promise.withResolvers<void>();
    const done: string[] = [];

    tasks.waitUntil(gate.promise.then(() => done.push("a")));
    tasks.waitUntil(Promise.reject(new Error("boom")));
    const draining = tasks.drain().then(() => done.push("drained"));
    gate.resolve();
    await draining;

    expect({ done, errors: onError.mock.calls.map(([e]) => String(e)) }).toStrictEqual({
      done: ["a", "drained"],
      errors: ["Error: boom"],
    });
  });
});
