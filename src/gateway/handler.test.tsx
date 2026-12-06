import type {
  APIInteractionResponse,
  APIInteractionResponseCallbackData,
} from "discord-api-types/v10";
import { assert, describe, expect, test, vi } from "vite-plus/test";
import type { SerializedMessage } from "../core/components/message.ts";
import { ActionRow, Button, TextDisplay, useInteraction, useState } from "../index.ts";
import { createDisact, type DisactOptions } from "../runtime/app.ts";
import { createMemoryStateStore } from "../runtime/store.ts";
import { defineView } from "../runtime/view.ts";
import {
  createCommandInteraction,
  createComponentInteraction,
  createMockRest,
  TEST_USER,
} from "../testing/index.ts";
import { createGatewayHandler, type GatewayHandlerOptions } from "./handler.ts";

/** ボタンの handler を止めておくための関門。テストごとに差し替える */
let clickGate: Promise<void> = Promise.resolve();

const Counter = defineView(
  // 常駐プロセスではメモリ上の store だけで完結できることを確かめる
  { name: "counter", storage: "store" },
  (props: { name: string }) => {
    const { user } = useInteraction();
    const [count, setCount] = useState(0);
    return (
      <>
        <TextDisplay>
          {props.name} / {user?.username ?? "?"} / {count}
        </TextDisplay>
        <ActionRow>
          <Button
            onClick={async () => {
              await clickGate;
              setCount((c) => c + 1);
            }}
          >
            +1
          </Button>
        </ActionRow>
      </>
    );
  },
);

/** モックの REST に届いたリクエストの記録 */
type Received =
  | { readonly kind: "callback"; readonly response: APIInteractionResponse }
  | { readonly kind: "edit"; readonly data: APIInteractionResponseCallbackData }
  | { readonly kind: "followup"; readonly data: APIInteractionResponseCallbackData };

/**
 * メッセージ JSON 内の TextDisplay の内容を取り出す。
 */
const textsOf = (data: unknown): string[] =>
  [...JSON.stringify(data).matchAll(/"type":10,"content":"([^"]*)"/g)].map((m) => m[1] ?? "");

/**
 * メッセージ JSON 内の最初の custom_id を取り出す。
 */
const customIdOf = (data: unknown): string => {
  const customId = /"custom_id":"([^"]*)"/.exec(JSON.stringify(data))?.[1];
  assert(customId !== undefined);
  return customId;
};

/**
 * 指定した時間だけ実時間で待つ。
 */
const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * モックの REST と Gateway の handler を作る。
 */
const setup = ({
  disact = {},
  handler = {},
}: {
  readonly disact?: Partial<DisactOptions>;
  readonly handler?: GatewayHandlerOptions;
} = {}) => {
  let callbackGate: Promise<void> = Promise.resolve();
  const mock = createMockRest();
  const received: Received[] = [];
  let current: APIInteractionResponseCallbackData = {};
  for (const token of ["command-token", "click-token"]) {
    mock.register(token, {
      callback: (response) => {
        received.push({ kind: "callback", response });
        if (response.type === 4 || response.type === 7) current = response.data ?? {};
      },
      editOriginal: (data) => {
        received.push({ kind: "edit", data });
        current = data;
      },
      followup: (data) => received.push({ kind: "followup", data }),
      getOriginal: () => current,
    });
  }
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/callback")) await callbackGate;
    return mock.fetch(input, init);
  };
  const app = createDisact({
    views: [Counter],
    store: createMemoryStateStore(),
    rest: { fetch },
    ...disact,
  });
  const gateway = createGatewayHandler(app, {
    rest: { fetch },
    commands: { counter: (_, { reply }) => reply(Counter, { name: "world" }) },
    ...handler,
  });
  /**
   * 返した関数を呼ぶまで、callback を Discord に届けない（届くのが遅い状況を作る）。
   */
  const holdCallback = (): (() => void) => {
    const gate = Promise.withResolvers<void>();
    callbackGate = gate.promise;
    return () => gate.resolve();
  };
  return { gateway, received, holdCallback };
};

/**
 * 記録したリクエストを、比べやすい形にする。
 */
const summarize = (received: readonly Received[]) =>
  received.map((r) =>
    r.kind === "callback"
      ? { kind: r.kind, response: r.response }
      : { kind: r.kind, texts: textsOf(r.data) },
  );

/**
 * コマンドの返信のメッセージから、ボタンを押した interaction を作る。
 */
const clickOn = (response: APIInteractionResponse | undefined) => {
  assert(response?.type === 4 && response.data !== undefined);
  const message: SerializedMessage = {
    flags: response.data.flags ?? 0,
    components: response.data.components ?? [],
    allowed_mentions: { parse: [] },
  };
  return createComponentInteraction({
    customId: customIdOf(message),
    componentType: 2,
    message,
    invoker: TEST_USER,
    token: "click-token",
  });
};

describe("createGatewayHandler", () => {
  test("コマンドの返信を callback で送り、そのボタンの操作も callback で送る", async () => {
    clickGate = Promise.resolve();
    const { gateway, received } = setup();

    const replied = await gateway.handle(
      createCommandInteraction({ name: "counter", token: "command-token" }),
    );
    const first = received[0];
    assert(first?.kind === "callback");
    const clicked = await gateway.handle(clickOn(first.response));
    await gateway.drain();

    expect({
      results: [replied, clicked],
      callbacks: received.map((r) => ({
        kind: r.kind,
        type: r.kind === "callback" ? r.response.type : undefined,
        texts: textsOf(r.kind === "callback" ? r.response : r.data),
      })),
    }).toStrictEqual({
      results: ["responded", "responded"],
      callbacks: [
        { kind: "callback", type: 4, texts: ["world / tester / 0"] },
        { kind: "callback", type: 7, texts: ["world / tester / 1"] },
      ],
    });
  });

  test("コマンドの処理が遅ければ defer を送り、その callback が届いてから元のメッセージを編集する", async () => {
    const commandGate = Promise.withResolvers<void>();
    const { gateway, received, holdCallback } = setup({
      handler: {
        deferAfterMs: 10,
        commands: {
          counter: async (_, { reply }) => {
            await commandGate.promise;
            return reply(Counter, { name: "late" });
          },
        },
      },
    });
    const release = holdCallback();

    const handling = gateway.handle(
      createCommandInteraction({ name: "counter", token: "command-token" }),
    );
    // defer した後に処理が終わっても、callback が届くまでは編集を送らない
    await sleep(30);
    commandGate.resolve();
    await sleep(30);
    const beforeAcknowledged = received.length;
    release();
    const result = await handling;
    await gateway.drain();

    expect({ result, beforeAcknowledged, received: summarize(received) }).toStrictEqual({
      result: "responded",
      beforeAcknowledged: 0,
      received: [
        { kind: "callback", response: { type: 5, data: { flags: 0 } } },
        { kind: "edit", texts: ["late / tester / 0"] },
      ],
    });
  });

  test("ボタンの処理が遅ければ defer を送り、その callback が届いてから元のメッセージを編集する", async () => {
    clickGate = Promise.resolve();
    const { gateway, received, holdCallback } = setup({ disact: { deferAfterMs: 10 } });
    await gateway.handle(createCommandInteraction({ name: "counter", token: "command-token" }));
    const reply = received[0];
    assert(reply?.kind === "callback");
    received.length = 0;
    const gate = Promise.withResolvers<void>();
    clickGate = gate.promise;
    const release = holdCallback();

    const handling = gateway.handle(clickOn(reply.response));
    await sleep(30);
    gate.resolve();
    await sleep(30);
    const beforeAcknowledged = received.length;
    release();
    const result = await handling;
    await gateway.drain();

    expect({ result, beforeAcknowledged, received: summarize(received) }).toStrictEqual({
      result: "responded",
      beforeAcknowledged: 0,
      received: [
        { kind: "callback", response: { type: 6 } },
        { kind: "edit", texts: ["world / tester / 1"] },
      ],
    });
  });

  test("処理しない interaction は fallback の応答を送り、fallback も無ければ何も送らない", async () => {
    const fallback = vi.fn(() => ({ type: 4, data: { content: "fallback" } }) as const);
    const withFallback = setup({ handler: { fallback } });
    const without = setup();
    const interaction = createCommandInteraction({ name: "unknown", token: "command-token" });

    const results = [
      await withFallback.gateway.handle(interaction),
      await without.gateway.handle(interaction),
    ];

    expect({
      results,
      withFallback: withFallback.received,
      without: without.received,
    }).toStrictEqual({
      results: ["responded", "unhandled"],
      withFallback: [{ kind: "callback", response: { type: 4, data: { content: "fallback" } } }],
      without: [],
    });
  });

  test("処理や callback の送信が失敗したら onError に渡し、reject しない", async () => {
    const onError = vi.fn();
    const failing = setup({
      handler: {
        onError,
        commands: {
          counter: () => {
            throw new Error("command failed");
          },
        },
      },
    });
    // token を登録していない interaction の callback は 404 になる
    const unknownToken = setup({ handler: { onError } });

    const results = [
      await failing.gateway.handle(
        createCommandInteraction({ name: "counter", token: "command-token" }),
      ),
      await unknownToken.gateway.handle(
        createCommandInteraction({ name: "counter", token: "unknown-token" }),
      ),
    ];

    expect({
      results,
      errors: onError.mock.calls.map(([error]: unknown[]) =>
        error instanceof Error ? error.name : String(error),
      ),
      received: failing.received,
    }).toStrictEqual({
      results: ["failed", "failed"],
      errors: ["Error", "DiscordApiError"],
      received: [],
    });
  });

  test("drain は処理中の interaction の応答と、その後の編集が終わるまで待つ", async () => {
    clickGate = Promise.resolve();
    const commandGate = Promise.withResolvers<void>();
    const { gateway, received } = setup({
      handler: {
        deferAfterMs: 10,
        commands: {
          counter: async (_, { reply }) => {
            await commandGate.promise;
            return reply(Counter, { name: "late" });
          },
        },
      },
    });

    void gateway.handle(createCommandInteraction({ name: "counter", token: "command-token" }));
    const draining = gateway.drain();
    await sleep(30);
    commandGate.resolve();
    await draining;

    expect(received.map((r) => r.kind)).toStrictEqual(["callback", "edit"]);
  });
});
