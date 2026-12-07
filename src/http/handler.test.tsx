import { generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import { assert, describe, expect, test, vi } from "vite-plus/test";
import type { DisactNode } from "../core/element.ts";
import {
  ActionRow,
  Button,
  File,
  Message,
  Suspense,
  TextDisplay,
  useInteraction,
  useState,
} from "../index.ts";
import { toNodeListener } from "../node/index.ts";
import { createDisact } from "../runtime/app.ts";
import { createBackgroundTasks } from "../runtime/background.ts";
import type { InteractionResponse, MessageData } from "../runtime/message-body.ts";
import { defineView } from "../runtime/view.ts";
import { createComponentInteraction, createMockRest, TEST_USER } from "../testing/index.ts";
import type { APIInteractionResponse } from "discord-api-types/v10";
import {
  type CommandHandler,
  createInteractionHandler,
  type InteractionHandlerOptions,
} from "./handler.ts";

interface Signer {
  readonly publicKeyHex: string;
  /** 署名つきのリクエストを作る */
  readonly request: (body: unknown, url?: string) => Promise<Request>;
}

/**
 * テスト用の鍵ペアを作り、署名つきのリクエストを作れるようにする。
 */
const createSigner = async (): Promise<Signer> => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" });
  assert(jwk.x !== undefined);
  return {
    publicKeyHex: Buffer.from(jwk.x, "base64url").toString("hex"),
    request: async (body, url = "https://bot.example.com/interactions") => {
      const text = JSON.stringify(body);
      const timestamp = "1700000000";
      const signature = sign(null, Buffer.from(timestamp + text), privateKey).toString("hex");
      return new Request(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature-ed25519": signature,
          "x-signature-timestamp": timestamp,
        },
        body: text,
      });
    },
  };
};

/**
 * handler の応答ボディを読む。テストでは handler が返した JSON の形を信頼する。
 */
const readResponse = async (response: Response): Promise<APIInteractionResponse> =>
  (await response.json()) as APIInteractionResponse;

const Attached = defineView("attached", (props: { text: string }) => (
  <Message files={[{ name: "hello.txt", data: props.text, description: "挨拶" }]}>
    <File url="attachment://hello.txt" />
  </Message>
));

const Hello = defineView("hello", (props: { name: string }) => {
  const { user } = useInteraction();
  const [count, setCount] = useState(0);
  return (
    <>
      <TextDisplay>
        {props.name} / {user?.username ?? "?"} / {count}
      </TextDisplay>
      <ActionRow>
        <Button onClick={() => setCount((c) => c + 1)}>+1</Button>
      </ActionRow>
    </>
  );
});

/**
 * スラッシュコマンドの interaction を作る。
 */
const commandInteraction = (name: string) => ({
  id: "700000000000000001",
  application_id: "400000000000000001",
  type: 2,
  token: "command-token",
  version: 1,
  locale: "ja",
  channel: { id: "200000000000000001", type: 0 },
  user: TEST_USER,
  data: { id: "800000000000000001", name, type: 1 },
});

/**
 * メッセージ JSON 内の TextDisplay の内容を取り出す。
 */
const textsOf = (data: unknown): string[] =>
  [...JSON.stringify(data).matchAll(/"type":10,"content":"([^"]*)"/g)].map((m) => m[1] ?? "");

/**
 * handler を作る。
 */
const setup = (
  signer: Signer,
  overrides: Partial<InteractionHandlerOptions> = {},
  disactOptions: { readonly deferAfterMs?: number } = {},
) => {
  const fetch = vi.fn(
    async (_input: string | URL | Request, _init?: RequestInit) =>
      new Response(null, { status: 204 }),
  );
  const app = createDisact({ views: [Hello], rest: { fetch }, ...disactOptions });
  const handler = createInteractionHandler(app, {
    publicKey: signer.publicKeyHex,
    commands: { hello: (_, { reply }) => reply(Hello, { name: "world" }) },
    ...overrides,
  });
  return { app, handler, fetch };
};

describe("createInteractionHandler", () => {
  test("PING に PONG を返す", async () => {
    const signer = await createSigner();
    const { handler } = setup(signer);

    const response = await handler(await signer.request({ type: 1 }));

    expect({ status: response.status, body: await response.json() }).toStrictEqual({
      status: 200,
      body: { type: 1 },
    });
  });

  test("署名が無い・不正なリクエストは 401 にする", async () => {
    const signer = await createSigner();
    const { handler } = setup(signer);
    const valid = await signer.request({ type: 1 });
    const tampered = new Request(valid.url, {
      method: "POST",
      headers: valid.headers,
      body: JSON.stringify({ type: 2 }),
    });
    const unsigned = new Request(valid.url, { method: "POST", body: "{}" });

    const statuses = [(await handler(tampered)).status, (await handler(unsigned)).status];

    expect(statuses).toStrictEqual([401, 401]);
  });

  test("publicKey に関数を渡すと、リクエストごとに渡した env から公開鍵を読む", async () => {
    const signer = await createSigner();
    const other = await createSigner();
    const app = createDisact({ views: [Hello] });
    const handler = createInteractionHandler<{ readonly KEY: string }>(app, {
      publicKey: (env) => env.KEY,
    });

    const statuses = [
      (await handler(await signer.request({ type: 1 }), { env: { KEY: signer.publicKeyHex } }))
        .status,
      (await handler(await signer.request({ type: 1 }), { env: { KEY: other.publicKeyHex } }))
        .status,
    ];

    expect(statuses).toStrictEqual([200, 401]);
  });

  test("publicKey に関数を渡したのに env が無ければ例外にする", async () => {
    const signer = await createSigner();
    const app = createDisact({ views: [Hello] });
    const handler = createInteractionHandler<{ readonly KEY: string }>(app, {
      publicKey: (env) => env.KEY,
    });

    await expect(handler(await signer.request({ type: 1 }))).rejects.toThrowError(
      "publicKey に関数を渡した場合は、handler の第 2 引数に env を渡してください",
    );
  });

  test("同じ公開鍵は、handler を作り直しても読み込みを 1 回で済ませる", async () => {
    const signer = await createSigner();
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    const app = createDisact({ views: [Hello] });

    for (let i = 0; i < 3; i++) {
      const handler = createInteractionHandler(app, { publicKey: signer.publicKeyHex });
      await handler(await signer.request({ type: 1 }));
    }

    expect(importKey).toHaveBeenCalledTimes(1);
    importKey.mockRestore();
  });

  test("コマンドで view を返信し、そのボタンの操作を処理する", async () => {
    const signer = await createSigner();
    const { handler } = setup(signer);
    const replied = await readResponse(
      await handler(await signer.request(commandInteraction("hello"))),
    );
    assert(replied.type === 4 && replied.data !== undefined);
    const message = replied.data;
    const customId = /"custom_id":"([^"]+)"/.exec(JSON.stringify(message))?.[1] ?? "";

    const updated = await readResponse(
      await handler(
        await signer.request(
          createComponentInteraction({
            customId,
            componentType: 2,
            message: {
              flags: 0,
              components: message.components ?? [],
              allowed_mentions: { parse: [] },
            },
          }),
        ),
      ),
    );

    expect({
      replied: [replied.type, JSON.stringify(replied).includes("world / tester / 0")],
      updated: [updated.type, JSON.stringify(updated).includes("world / tester / 1")],
    }).toStrictEqual({ replied: [4, true], updated: [7, true] });
  });

  test("ephemeral を指定して返信できる", async () => {
    const signer = await createSigner();
    const { handler } = setup(signer, {
      commands: { hello: (_, { reply }) => reply(Hello, { name: "x" }, { ephemeral: true }) },
    });

    const replied = await readResponse(
      await handler(await signer.request(commandInteraction("hello"))),
    );

    assert(replied.type === 4);
    expect(replied.data?.flags).toBe((1 << 15) | (1 << 6));
  });

  test("コマンドの処理が遅ければ先に defer し、結果を元のメッセージの編集で送る", async () => {
    const signer = await createSigner();
    const gate = Promise.withResolvers<void>();
    const { handler, fetch } = setup(
      signer,
      {
        commands: {
          hello: {
            ephemeral: true,
            handle: async (_, { reply }) => {
              await gate.promise;
              return reply(Hello, { name: "late" });
            },
          },
        },
      },
      { deferAfterMs: 10 },
    );
    const tasks = createBackgroundTasks();

    const response = await readResponse(
      await handler(await signer.request(commandInteraction("hello")), tasks),
    );
    gate.resolve();
    await tasks.drain();

    const [url, init] = fetch.mock.calls[0] ?? [];
    expect({
      response,
      url: url instanceof Request ? url.url : url?.toString(),
      method: init?.method,
      edited: typeof init?.body === "string" && init.body.includes("late / tester / 0"),
    }).toStrictEqual({
      response: { type: 5, data: { flags: 64 } },
      url: "https://discord.com/api/v10/webhooks/400000000000000001/command-token/messages/@original",
      method: "PATCH",
      edited: true,
    });
  });

  test("添付ファイルのある返信は callback に multipart/form-data で送り、HTTP には 202 を返す", async () => {
    const signer = await createSigner();
    const rest = createMockRest();
    const callbacks: InteractionResponse[] = [];
    rest.register("command-token", {
      editOriginal: () => {},
      followup: () => {},
      getOriginal: () => ({}),
      callback: (response) => callbacks.push(response),
    });
    const app = createDisact({ views: [Attached], rest: { fetch: rest.fetch }, dev: true });
    const handler = createInteractionHandler(app, {
      publicKey: signer.publicKeyHex,
      commands: { hello: (_, { reply }) => reply(Attached, { text: "hello" }) },
    });

    const response = await handler(await signer.request(commandInteraction("hello")));
    const [callback] = callbacks;
    assert(callback?.type === 4);
    const [file] = callback.data.files ?? [];
    assert(file !== undefined && file.data instanceof Blob);

    expect({
      status: response.status,
      body: await response.text(),
      file: [file.name, file.description, await file.data.text()],
      components: callback.data.components,
    }).toStrictEqual({
      status: 202,
      body: "",
      file: ["hello.txt", "挨拶", "hello"],
      components: [{ type: 13, file: { url: "attachment://hello.txt" } }],
    });
  });

  test("defer した後の添付ファイルのある返信は、元のメッセージの編集で添付する", async () => {
    const signer = await createSigner();
    const rest = createMockRest();
    const edits: MessageData[] = [];
    rest.register("command-token", {
      editOriginal: (data) => edits.push(data),
      followup: () => {},
      getOriginal: () => ({}),
    });
    const gate = Promise.withResolvers<void>();
    const app = createDisact({ views: [Attached], rest: { fetch: rest.fetch }, deferAfterMs: 10 });
    const handler = createInteractionHandler(app, {
      publicKey: signer.publicKeyHex,
      commands: {
        hello: async (_, { reply }) => {
          await gate.promise;
          return reply(Attached, { text: "late" });
        },
      },
    });
    const tasks = createBackgroundTasks();

    const response = await readResponse(
      await handler(await signer.request(commandInteraction("hello")), tasks),
    );
    gate.resolve();
    await tasks.drain();
    const file = edits[0]?.files?.[0];
    assert(file !== undefined && file.data instanceof Blob);

    expect({ response, file: [file.name, await file.data.text()] }).toStrictEqual({
      response: { type: 5, data: { flags: 0 } },
      file: ["hello.txt", "late"],
    });
  });

  test("処理しない interaction は fallback に渡し、無ければ 400 にする", async () => {
    const signer = await createSigner();
    const fallback = vi.fn(() => ({ type: 4, data: { content: "fallback" } }) as const);
    const withFallback = setup(signer, { fallback }).handler;
    const without = setup(signer).handler;

    const results = [
      await readResponse(await withFallback(await signer.request(commandInteraction("unknown")))),
      (await without(await signer.request(commandInteraction("unknown")))).status,
    ];

    expect(results).toStrictEqual([{ type: 4, data: { content: "fallback" } }, 400]);
  });
});

describe("toNodeListener", () => {
  test("node:http のサーバーで handler を動かせる", async () => {
    const signer = await createSigner();
    const { handler } = setup(signer);
    const server = createServer(toNodeListener(handler));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    assert(typeof address === "object" && address !== null);
    const { port } = address;

    try {
      const request = await signer.request({ type: 1 }, `http://127.0.0.1:${port}/interactions`);
      const response = await fetch(request.url, {
        method: "POST",
        headers: request.headers,
        body: await request.text(),
      });

      expect({ status: response.status, body: await response.json() }).toStrictEqual({
        status: 200,
        body: { type: 1 },
      });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("初回の描画が Discord の応答期限（3 秒）を超える場合", () => {
  /** Discord が最初の応答を待つ時間 */
  const DISCORD_RESPONSE_LIMIT_MS = 3000;
  /** 応答期限を超える描画の時間 */
  const SLOW_RENDER_MS = 3500;

  /**
   * 描画に SLOW_RENDER_MS かかる async コンポーネント。
   */
  const SlowContent = async (props: { label: string }): Promise<DisactNode> => {
    await new Promise((resolve) => setTimeout(resolve, SLOW_RENDER_MS));
    return <TextDisplay>{props.label}</TextDisplay>;
  };

  const WithSuspense = defineView("with-suspense", () => (
    <>
      <TextDisplay>見出し</TextDisplay>
      <Suspense fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <SlowContent label="中身" />
      </Suspense>
    </>
  ));

  const WithoutSuspense = defineView("without-suspense", () => (
    <>
      <TextDisplay>見出し</TextDisplay>
      <SlowContent label="中身" />
    </>
  ));

  /**
   * 既定の設定（deferAfterMs を省略）で handler を作り、コマンドを実行する。
   * 時刻はフェイクタイマーで進め、応答を返した時刻と webhook への送信を記録する。
   */
  const run = async (
    command: CommandHandler,
    { delayBeforeCommandMs = 0 }: { readonly delayBeforeCommandMs?: number } = {},
  ) => {
    const signer = await createSigner();
    const fetch = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        new Response(null, { status: 204 }),
    );
    const app = createDisact({ views: [WithSuspense, WithoutSuspense], rest: { fetch } });
    const started = Promise.withResolvers<void>();
    const handler = createInteractionHandler(app, {
      publicKey: signer.publicKeyHex,
      commands: {
        slow: async (interaction, context) => {
          started.resolve();
          return command(interaction, context);
        },
      },
    });
    const tasks = createBackgroundTasks();
    const request = await signer.request(commandInteraction("slow"));

    vi.useFakeTimers();
    try {
      const startedAt = Date.now();
      let respondedAt: number | undefined;
      const responding = handler(request, tasks).then(async (response) => {
        respondedAt = Date.now();
        return readResponse(response);
      });
      // 署名の検証はタイマーに依存しないので、コマンドの handler が呼ばれるまで実時間で待つ
      await started.promise;
      await vi.advanceTimersByTimeAsync(delayBeforeCommandMs + SLOW_RENDER_MS + 1000);
      const response = await responding;
      await tasks.drain();

      return {
        response,
        elapsedMs: (respondedAt ?? Number.POSITIVE_INFINITY) - startedAt,
        edits: fetch.mock.calls.map(([url, init]) => ({
          url: url instanceof Request ? url.url : url.toString(),
          method: init?.method,
          texts: textsOf(typeof init?.body === "string" ? JSON.parse(init.body) : undefined),
        })),
      };
    } finally {
      vi.useRealTimers();
    }
  };

  const ORIGINAL =
    "https://discord.com/api/v10/webhooks/400000000000000001/command-token/messages/@original";

  test("Suspense の中身が間に合わなければ、期限内に fallback で返信し、中身ができたら編集する", async () => {
    const { response, elapsedMs, edits } = await run((_, { reply }) => reply(WithSuspense, {}));

    expect({
      type: response.type,
      texts: textsOf(response),
      inTime: elapsedMs < DISCORD_RESPONSE_LIMIT_MS,
      edits,
    }).toStrictEqual({
      type: 4,
      texts: ["見出し", "読み込み中"],
      inTime: true,
      edits: [{ url: ORIGINAL, method: "PATCH", texts: ["見出し", "中身"] }],
    });
  });

  test("Suspense の外の描画が間に合わなければ、期限内に defer し、描画できたら編集する", async () => {
    const { response, elapsedMs, edits } = await run((_, { reply }) => reply(WithoutSuspense, {}));

    expect({ response, inTime: elapsedMs < DISCORD_RESPONSE_LIMIT_MS, edits }).toStrictEqual({
      response: { type: 5, data: { flags: 0 } },
      inTime: true,
      edits: [{ url: ORIGINAL, method: "PATCH", texts: ["見出し", "中身"] }],
    });
  });

  test("reply の前の処理で defer した後に Suspense の中身が遅れても、fallback の後に中身で編集する", async () => {
    const { response, elapsedMs, edits } = await run(
      async (_, { reply }) => {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        return reply(WithSuspense, {});
      },
      { delayBeforeCommandMs: 2500 },
    );

    expect({ response, inTime: elapsedMs < DISCORD_RESPONSE_LIMIT_MS, edits }).toStrictEqual({
      response: { type: 5, data: { flags: 0 } },
      inTime: true,
      edits: [
        { url: ORIGINAL, method: "PATCH", texts: ["見出し", "読み込み中"] },
        { url: ORIGINAL, method: "PATCH", texts: ["見出し", "中身"] },
      ],
    });
  });
});

describe("コマンドの返信が Discord に反映される前の差し替え", () => {
  test("defer した後の返信（fallback）の編集が終わる前に中身ができても、最後は中身で編集する", async () => {
    const signer = await createSigner();
    const content = Promise.withResolvers<void>();
    const Slow = async (): Promise<DisactNode> => {
      await content.promise;
      return <TextDisplay>中身</TextDisplay>;
    };
    const Report = defineView("report", () => {
      const [count, setCount] = useState(0);
      return (
        <>
          <Suspense fallback={<TextDisplay>読み込み中</TextDisplay>}>
            <Slow />
          </Suspense>
          <ActionRow>
            <Button onClick={() => setCount((c) => c + 1)}>{`更新 ${count}`}</Button>
          </ActionRow>
        </>
      );
    });
    // 最初の編集（fallback）だけ Discord に反映されるまで時間がかかり、後の編集に追い越されうる
    let original: unknown = { components: [] };
    const edits: string[][] = [];
    const fetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") return Response.json(original);
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      edits.push(textsOf(body));
      await new Promise((resolve) => setTimeout(resolve, edits.length === 1 ? 400 : 0));
      original = body;
      return new Response(null, { status: 204 });
    });
    const gate = Promise.withResolvers<void>();
    const app = createDisact({ views: [Report], rest: { fetch }, deferAfterMs: 10 });
    const handler = createInteractionHandler(app, {
      publicKey: signer.publicKeyHex,
      commands: {
        report: async (_, { reply }) => {
          await gate.promise;
          return reply(Report, {});
        },
      },
    });
    const tasks = createBackgroundTasks();

    const response = await readResponse(
      await handler(await signer.request(commandInteraction("report")), tasks),
    );
    gate.resolve();
    // fallback の編集を送り始めてから中身を終わらせる
    await vi.waitFor(() => expect(edits).toHaveLength(1));
    content.resolve();
    await tasks.drain();

    expect({
      response,
      edits,
      final: textsOf(original),
    }).toStrictEqual({
      response: { type: 5, data: { flags: 0 } },
      edits: [["読み込み中"], ["中身"]],
      final: ["中身"],
    });
  });
});
