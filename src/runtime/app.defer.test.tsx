import { describe, expect, test, vi } from "vite-plus/test";
import { ActionRow, Button, TextDisplay, useState } from "../index.ts";
import { createComponentInteraction } from "../testing/index.ts";
import { createDisact } from "./app.ts";
import { createBackgroundTasks } from "./background.ts";
import { defineView } from "./view.ts";

/**
 * fetch に渡された URL を文字列にする。
 */
const urlOf = (input: string | URL | Request): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/**
 * webhook への送信を記録する fetch を作る。
 */
const createRecordingFetch = () => {
  const calls: { method: string | undefined; path: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      method: init?.method,
      path: new URL(urlOf(input)).pathname.replace("/api/v10", ""),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return new Response(null, { status: 204 });
  });
  return { fetch: fetchMock, calls };
};

/**
 * メッセージ JSON 内の TextDisplay の内容を取り出す。
 */
const textsOf = (data: unknown): string[] =>
  [...JSON.stringify(data).matchAll(/"type":10,"content":"([^"]*)"/g)].map((m) => m[1] ?? "");

/**
 * 1 つのボタンを持つ view を描画し、そのボタンを押す interaction を作る。
 */
const setup = async (
  handler: (
    set: (status: string) => void,
  ) => (event: { flush: () => Promise<void> }) => Promise<void>,
  deferAfterMs: number,
) => {
  const Slow = defineView("slow", () => {
    const [status, setStatus] = useState("idle");
    return (
      <>
        <TextDisplay>{status}</TextDisplay>
        <ActionRow>
          <Button onClick={handler(setStatus)}>go</Button>
        </ActionRow>
      </>
    );
  });
  const { fetch, calls } = createRecordingFetch();
  const onError = vi.fn();
  const app = createDisact({ views: [Slow], rest: { fetch }, deferAfterMs, onError });
  const message = await app.renderMessage(Slow, {});
  const customId = /"custom_id":"([^"]+)"/.exec(JSON.stringify(message))?.[1] ?? "";
  const interaction = createComponentInteraction({ customId, componentType: 2, message });
  const tasks = createBackgroundTasks();
  return { app, interaction, tasks, calls, onError };
};

describe("dispatchComponent の応答のタイミング", () => {
  test("処理が期限を超えたら先に defer し、終わったら元のメッセージを編集する", async () => {
    const gate = Promise.withResolvers<void>();
    const { app, interaction, tasks, calls } = await setup(
      (set) => async () => {
        await gate.promise;
        set("done");
      },
      10,
    );

    const initial = await app.dispatchComponent(interaction, tasks);
    gate.resolve();
    await tasks.drain();

    expect({
      initial,
      calls: calls.map((call) => ({ ...call, body: textsOf(call.body) })),
    }).toStrictEqual({
      initial: { type: 6 },
      calls: [
        {
          method: "PATCH",
          path: "/webhooks/400000000000000001/test-token/messages/@original",
          body: ["done"],
        },
      ],
    });
  });

  test("flush すると途中の state で応答し、残りの更新は編集で送る", async () => {
    const gate = Promise.withResolvers<void>();
    const { app, interaction, tasks, calls } = await setup(
      (set) => async (event) => {
        set("loading");
        await event.flush();
        await gate.promise;
        set("done");
      },
      10_000,
    );

    const initial = await app.dispatchComponent(interaction, tasks);
    gate.resolve();
    await tasks.drain();

    expect({
      initialType: initial?.type,
      initialTexts: textsOf(initial),
      edits: calls.map((call) => textsOf(call.body)),
    }).toStrictEqual({ initialType: 7, initialTexts: ["loading"], edits: [["done"]] });
  });

  test("defer した後に handler が失敗したら、エラーを追加のメッセージで送る", async () => {
    const gate = Promise.withResolvers<void>();
    const { app, interaction, tasks, calls, onError } = await setup(
      () => async () => {
        await gate.promise;
        throw new Error("boom");
      },
      10,
    );

    const initial = await app.dispatchComponent(interaction, tasks);
    gate.resolve();
    await tasks.drain();

    expect({
      initial,
      calls,
      errors: onError.mock.calls.map(([error]) => String(error)),
    }).toStrictEqual({
      initial: { type: 6 },
      calls: [
        {
          method: "POST",
          path: "/webhooks/400000000000000001/test-token",
          body: {
            content: "処理中にエラーが発生しました。",
            flags: 64,
            allowed_mentions: { parse: [] },
          },
        },
      ],
      errors: ["Error: boom"],
    });
  });
});
