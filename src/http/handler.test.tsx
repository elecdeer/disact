import { generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import { assert, describe, expect, test, vi } from "vite-plus/test";
import { ActionRow, Button, TextDisplay, useInteraction, useState } from "../index.ts";
import { toNodeListener } from "../node/index.ts";
import { createDisact } from "../runtime/app.ts";
import { createBackgroundTasks } from "../runtime/background.ts";
import { defineView } from "../runtime/view.ts";
import { createComponentInteraction, TEST_USER } from "../testing/index.ts";
import type { APIInteractionResponse } from "discord-api-types/v10";
import { createInteractionHandler, type InteractionHandlerOptions } from "./handler.ts";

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
 * handler を作る。
 */
const setup = (signer: Signer, overrides: Partial<InteractionHandlerOptions> = {}) => {
  const fetch = vi.fn(
    async (_input: string | URL | Request, _init?: RequestInit) =>
      new Response(null, { status: 204 }),
  );
  const app = createDisact({ views: [Hello], rest: { fetch } });
  const handler = createInteractionHandler(app, {
    publicKey: signer.publicKeyHex,
    rest: { fetch },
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
    const { handler, fetch } = setup(signer, {
      deferAfterMs: 10,
      commands: {
        hello: {
          ephemeral: true,
          handle: async (_, { reply }) => {
            await gate.promise;
            return reply(Hello, { name: "late" });
          },
        },
      },
    });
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
