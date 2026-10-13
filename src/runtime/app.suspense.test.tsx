import { describe, expect, test, vi } from "vite-plus/test";
import { ActionRow, Button, Suspense, TextDisplay, useState } from "../index.ts";
import type { DisactNode } from "../core/element.ts";
import { createComponentInteraction } from "../testing/index.ts";
import { createDisact } from "./app.ts";
import { createBackgroundTasks } from "./background.ts";
import { defineView } from "./view.ts";

/**
 * メッセージ JSON 内の TextDisplay の内容を取り出す。
 */
const textsOf = (data: unknown): string[] =>
  [...JSON.stringify(data).matchAll(/"type":10,"content":"([^"]*)"/g)].map((m) => m[1] ?? "");

/**
 * webhook への送信を記録する fetch を作る。
 */
const createRecordingFetch = () => {
  const bodies: unknown[] = [];
  const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(typeof init?.body === "string" ? JSON.parse(init.body) : undefined);
    return new Response(null, { status: 204 });
  });
  return { fetch: fetchMock, bodies };
};

/**
 * 読み込みに時間がかかる部分を Suspense で包んだ view を作る。
 */
const setup = (options: { readonly slowInitially?: boolean } = {}) => {
  const deferAfterMs = 600;
  const gate = Promise.withResolvers<void>();
  const onError = vi.fn();
  let fail = false;
  // 初回の描画（count が 0）は、slowInitially を指定しない限りすぐ終わる
  const Slow = async (props: { count: number }): Promise<DisactNode> => {
    if (props.count !== 0 || options.slowInitially === true) {
      await gate.promise;
      if (fail) throw new Error("取得に失敗しました");
    }
    return <TextDisplay>結果 {props.count}</TextDisplay>;
  };
  const Report = defineView("report", () => {
    const [count, setCount] = useState(0);
    return (
      <>
        <TextDisplay>集計 {count}</TextDisplay>
        <Suspense
          fallback={
            <>
              <TextDisplay>集計中</TextDisplay>
              <ActionRow>
                <Button onClick={() => setCount(-1)}>キャンセル</Button>
              </ActionRow>
            </>
          }
        >
          <Slow count={count} />
        </Suspense>
        <ActionRow>
          <Button onClick={() => setCount((c) => c + 1)}>更新</Button>
        </ActionRow>
      </>
    );
  });
  const { fetch, bodies } = createRecordingFetch();
  const app = createDisact({ views: [Report], rest: { fetch }, deferAfterMs, onError });
  return {
    app,
    Report,
    gate,
    bodies,
    onError,
    failContent: () => {
      fail = true;
    },
  };
};

/**
 * メッセージから、ラベルが一致するボタンの custom_id を取り出す。
 */
const customIdOf = (message: unknown, label: string): string => {
  const json = JSON.stringify(message);
  const match = new RegExp(`"label":"${label}"[^}]*"custom_id":"([^"]+)"`).exec(json);
  return match?.[1] ?? "";
};

describe("Suspense と dispatch", () => {
  test("中身が期限に間に合えば、fallback を出さずに中身で応答する", async () => {
    const { app, Report, gate, bodies } = setup();
    gate.resolve();
    const message = await app.renderMessage(Report, {});
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(message, "更新"),
        componentType: 2,
        message,
      }),
      tasks,
    );
    await tasks.drain();

    expect({ initial: textsOf(response), edits: bodies.length }).toStrictEqual({
      initial: ["集計 1", "結果 1"],
      edits: 0,
    });
  });

  test("期限を過ぎると fallback で応答し、中身ができしだい編集で差し替える", async () => {
    const { app, Report, gate, bodies } = setup();
    const message = await app.renderMessage(Report, {});
    const tasks = createBackgroundTasks();

    const responding = app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(message, "更新"),
        componentType: 2,
        message,
      }),
      tasks,
    );
    const response = await responding;
    gate.resolve();
    await tasks.drain();

    expect({ initial: textsOf(response), edits: bodies.map(textsOf) }).toStrictEqual({
      initial: ["集計 1", "集計中"],
      edits: [["集計 1", "結果 1"]],
    });
  });

  test("fallback に置いたボタンも押せる", async () => {
    const { app, Report, gate } = setup();
    const message = await app.renderMessage(Report, {});
    const loading = await app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(message, "更新"),
        componentType: 2,
        message,
      }),
    );
    const loadingMessage = loading?.type === 7 ? { ...message, ...loading.data } : message;
    gate.resolve();

    const response = await app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(loadingMessage, "キャンセル"),
        componentType: 2,
        message: loadingMessage,
      }),
    );

    expect({ loading: textsOf(loading), canceled: textsOf(response) }).toStrictEqual({
      loading: ["集計 1", "集計中"],
      canceled: ["集計 -1", "結果 -1"],
    });
  });

  test("差し替える前に中身の描画が失敗したら onError に渡し、fallback のままにする", async () => {
    const { app, Report, gate, bodies, onError, failContent } = setup();
    const message = await app.renderMessage(Report, {});
    failContent();
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(message, "更新"),
        componentType: 2,
        message,
      }),
      tasks,
    );
    gate.resolve();
    await tasks.drain();

    expect({
      initial: textsOf(response),
      edits: bodies.length,
      errors: onError.mock.calls.map(([error]) => String(error)),
    }).toStrictEqual({
      initial: ["集計 1", "集計中"],
      edits: 0,
      errors: ["Error: 取得に失敗しました"],
    });
  });
});

describe("Suspense と renderMessage", () => {
  test("deadline と onUpdate を渡すと、fallback で返して中身ができたら onUpdate で送る", async () => {
    const { app, Report, gate } = setup({ slowInitially: true });
    const onUpdate = vi.fn(async (_message: unknown) => {});
    const tasks = createBackgroundTasks();

    const message = await app.renderMessage(
      Report,
      {},
      { deadline: Date.now(), onUpdate, waitUntil: tasks.waitUntil },
    );
    gate.resolve();
    await tasks.drain();

    expect({
      initial: textsOf(message),
      updates: onUpdate.mock.calls.map(([updated]) => textsOf(updated)),
    }).toStrictEqual({ initial: ["集計 0", "集計中"], updates: [["集計 0", "結果 0"]] });
  });

  test("onUpdate が無ければ中身ができるまで待つ", async () => {
    const { app, Report, gate } = setup({ slowInitially: true });

    const rendering = app.renderMessage(Report, {}, { deadline: Date.now() });
    gate.resolve();

    expect(textsOf(await rendering)).toStrictEqual(["集計 0", "結果 0"]);
  });
});
