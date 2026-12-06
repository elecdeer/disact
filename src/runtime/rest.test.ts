import { describe, expect, test, vi } from "vite-plus/test";
import { createBackgroundTasks } from "./background.ts";
import { createAttachmentTracker } from "./message-body.ts";
import { createInteractionWebhook, DiscordApiError, sendInteractionCallback } from "./rest.ts";

/**
 * fetch に渡された URL を文字列にする。
 */
const urlOf = (input: string | URL | Request): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/**
 * fetch に渡された body を、比べやすい形にする。
 * multipart/form-data は payload_json の JSON と、ファイルのフィールド名・ファイル名の組にする。
 */
const readBody = (body: RequestInit["body"]): unknown => {
  if (typeof body === "string") return JSON.parse(body);
  if (!(body instanceof FormData)) return undefined;
  const payload = body.get("payload_json");
  return {
    payload_json: typeof payload === "string" ? JSON.parse(payload) : undefined,
    files: [...body.entries()].flatMap(([name, value]) =>
      value instanceof File ? [[name, value.name]] : [],
    ),
  };
};

/**
 * 呼び出しを記録し、順に responses を返す fetch を作る。
 */
const createFetch = (responses: readonly Response[]) => {
  const calls: {
    url: string;
    method: string | undefined;
    body: unknown;
    contentType: string | null;
  }[] = [];
  let index = 0;
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: urlOf(input),
      method: init?.method,
      body: readBody(init?.body),
      contentType: new Headers(init?.headers).get("content-type"),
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
        contentType: "application/json",
      },
      {
        url: "https://discord.com/api/v10/webhooks/app/token",
        method: "POST",
        body: { content: "followup" },
        contentType: "application/json",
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
          contentType: null,
        },
      ],
    });
  });

  test("添付ファイルがあれば、編集と追加のメッセージを multipart/form-data で送る", async () => {
    const { fetch, calls } = createFetch([new Response(null, { status: 204 })]);
    const webhook = createInteractionWebhook("app", "token", { fetch });
    const files = [{ name: "a.txt", data: "a", description: "説明" }];

    await webhook.editOriginal({ components: [], files });
    await webhook.followup({ components: [], files });

    const expected = {
      payload_json: {
        components: [],
        attachments: [{ id: 0, filename: "a.txt", description: "説明" }],
      },
      files: [["files[0]", "a.txt"]],
    };
    expect(
      calls.map(({ method, body, contentType }) => ({ method, body, contentType })),
    ).toStrictEqual([
      { method: "PATCH", body: expected, contentType: null },
      { method: "POST", body: expected, contentType: null },
    ]);
  });

  test("multipart/form-data のリクエストも、429 なら body を作り直して再試行する", async () => {
    const { fetch, calls } = createFetch([
      Response.json({ retry_after: 0 }, { status: 429 }),
      new Response(null, { status: 204 }),
    ]);
    const webhook = createInteractionWebhook("app", "token", { fetch, sleep: async () => {} });

    await webhook.editOriginal({ files: [{ name: "a.txt", data: "a" }] });

    const bodies = fetch.mock.calls.map(([, init]) => init?.body);
    expect({
      calls: calls.map((call) => call.body),
      distinct: bodies[0] !== bodies[1],
    }).toStrictEqual({
      calls: [
        {
          payload_json: { attachments: [{ id: 0, filename: "a.txt" }] },
          files: [["files[0]", "a.txt"]],
        },
        {
          payload_json: { attachments: [{ id: 0, filename: "a.txt" }] },
          files: [["files[0]", "a.txt"]],
        },
      ],
      distinct: true,
    });
  });

  test("reuse を指定したファイルは、編集で返された添付の id を使い、アップロードせずに残す", async () => {
    const { fetch, calls } = createFetch([
      Response.json({ attachments: [{ id: "111", filename: "a.png" }] }),
    ]);
    const webhook = createInteractionWebhook("app", "token", { fetch });
    const render = vi.fn(() => "png");
    const files = [{ name: "a.png", data: render, reuse: true }];

    await webhook.editOriginal({ components: [], files });
    await webhook.editOriginal({ components: [], files });

    expect({
      bodies: calls.map(({ body, contentType }) => ({ body, contentType })),
      rendered: render.mock.calls.length,
    }).toStrictEqual({
      bodies: [
        {
          body: {
            payload_json: {
              components: [],
              attachments: [{ id: 0, filename: "a.png" }],
            },
            files: [["files[0]", "a.png"]],
          },
          contentType: null,
        },
        {
          body: { components: [], attachments: [{ id: "111", filename: "a.png" }] },
          contentType: "application/json",
        },
      ],
      rendered: 1,
    });
  });

  test("Components V2 のメッセージでは、返された部品の attachment_id から添付の id を覚える", async () => {
    const { fetch, calls } = createFetch([
      Response.json({
        attachments: [],
        components: [
          {
            type: 13,
            name: "a.png",
            file: {
              url: "https://cdn.discordapp.com/attachments/1/111/a.png?ex=1",
              attachment_id: "111",
            },
          },
        ],
      }),
    ]);
    const webhook = createInteractionWebhook("app", "token", { fetch });
    const files = [{ name: "a.png", data: "png", reuse: true }];

    await webhook.editOriginal({ files });
    await webhook.editOriginal({ files });

    expect(calls[1]?.body).toStrictEqual({ attachments: [{ id: "111", filename: "a.png" }] });
  });

  test("tracker を渡すと、元のメッセージに付いている添付から使い回す", async () => {
    const { fetch, calls } = createFetch([new Response(null, { status: 204 })]);
    const tracker = createAttachmentTracker([{ id: "5", filename: "a.png" }]);
    const webhook = createInteractionWebhook("app", "token", { fetch }, tracker);

    await webhook.editOriginal({ files: [{ name: "a.png", data: "png", reuse: true }] });

    expect(calls.map((call) => call.body)).toStrictEqual([
      { attachments: [{ id: "5", filename: "a.png" }] },
    ]);
  });

  test("中身が関数のファイルは、429 で再試行しても 1 回だけ呼ぶ", async () => {
    const { fetch } = createFetch([
      Response.json({ retry_after: 0 }, { status: 429 }),
      new Response(null, { status: 204 }),
    ]);
    const webhook = createInteractionWebhook("app", "token", { fetch, sleep: async () => {} });
    const render = vi.fn(() => "x");

    await webhook.followup({ files: [{ name: "a.txt", data: render }] });

    expect({ requests: fetch.mock.calls.length, rendered: render.mock.calls.length }).toStrictEqual(
      { requests: 2, rendered: 1 },
    );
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
        contentType: "application/json",
      },
    ]);
  });

  test("添付ファイルのある応答は multipart/form-data で送る", async () => {
    const { fetch, calls } = createFetch([new Response(null, { status: 204 })]);

    await sendInteractionCallback(
      { id: "1", token: "t" },
      { type: 4, data: { components: [], files: [{ name: "a.png", data: "png" }] } },
      { fetch },
    );

    expect(calls).toStrictEqual([
      {
        url: "https://discord.com/api/v10/interactions/1/t/callback",
        method: "POST",
        body: {
          payload_json: {
            type: 4,
            data: { components: [], attachments: [{ id: 0, filename: "a.png" }] },
          },
          files: [["files[0]", "a.png"]],
        },
        contentType: null,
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
