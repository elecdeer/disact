/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { createExecutionContext, runDurableObjectAlarm } from "cloudflare:test";
import { describe, expect, test } from "vitest";
import { createDisact } from "../runtime/app.ts";
import {
  createDurableObjectStateStore,
  createWorkerHandler,
  type DisactStateObject,
} from "./index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      readonly STATE: DurableObjectNamespace<DisactStateObject>;
    }
  }
}

const snapshot = { props: { label: "回数" }, state: { "0": { "0": 1 } } };

describe("createDurableObjectStateStore", () => {
  test("保存した view の状態を読み出せる", async () => {
    const store = createDurableObjectStateStore(env.STATE);

    const saved = await store.save("instance-a", snapshot, null);
    const loaded = await store.load("instance-a");

    expect({ saved, loaded }).toStrictEqual({ saved: true, loaded: { snapshot, revision: 1 } });
  });

  test("revision が一致しない保存は失敗する", async () => {
    const store = createDurableObjectStateStore(env.STATE);
    await store.save("instance-b", snapshot, null);

    const results = [
      await store.save("instance-b", snapshot, null),
      await store.save("instance-b", snapshot, 1),
      await store.save("instance-b", snapshot, 1),
    ];

    expect(results).toStrictEqual([false, true, false]);
  });

  test("同時に来た保存は、どちらか一方だけが成功する", async () => {
    const store = createDurableObjectStateStore(env.STATE);
    await store.save("instance-c", snapshot, null);

    const results = await Promise.all([
      store.save("instance-c", { ...snapshot, props: { label: "a" } }, 1),
      store.save("instance-c", { ...snapshot, props: { label: "b" } }, 1),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
  });

  test("保存されていない instance は undefined を返す", async () => {
    const store = createDurableObjectStateStore(env.STATE);

    expect(await store.load("missing")).toBeUndefined();
  });

  test("ttlMs を指定すると、期限の alarm で状態を削除する", async () => {
    const store = createDurableObjectStateStore(env.STATE, { ttlMs: 60_000 });
    await store.save("instance-d", snapshot, null);

    const ran = await runDurableObjectAlarm(env.STATE.getByName("instance-d"));

    expect({ ran, loaded: await store.load("instance-d") }).toStrictEqual({
      ran: true,
      loaded: undefined,
    });
  });
});

/**
 * テスト用の Ed25519 の鍵を作り、署名つきの PING のリクエストを作れるようにする。
 */
const createSigner = async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  if (!("privateKey" in keys)) throw new TypeError("鍵ペアを作れませんでした");
  const exported = await crypto.subtle.exportKey("raw", keys.publicKey);
  if (!(exported instanceof ArrayBuffer)) throw new TypeError("公開鍵を書き出せませんでした");
  const raw = new Uint8Array(exported);
  return {
    publicKeyHex: [...raw].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
    ping: async (): Promise<Request> => {
      const body = JSON.stringify({ type: 1 });
      const timestamp = "1700000000";
      const signature = new Uint8Array(
        await crypto.subtle.sign(
          "Ed25519",
          keys.privateKey,
          new TextEncoder().encode(timestamp + body),
        ),
      );
      return new Request("https://bot.example.com/interactions", {
        method: "POST",
        headers: {
          "x-signature-ed25519": [...signature]
            .map((byte) => byte.toString(16).padStart(2, "0"))
            .join(""),
          "x-signature-timestamp": timestamp,
        },
        body,
      });
    },
  };
};

describe("createWorkerHandler", () => {
  test("env から公開鍵を読んで、署名を検証する", async () => {
    const signer = await createSigner();
    const worker = createWorkerHandler<{ readonly KEY: string }>(createDisact({ views: [] }), {
      publicKey: (workerEnv) => workerEnv.KEY,
    });

    const response = await worker.fetch(
      await signer.ping(),
      { KEY: signer.publicKeyHex },
      createExecutionContext(),
    );

    expect({ status: response.status, body: await response.json() }).toStrictEqual({
      status: 200,
      body: { type: 1 },
    });
  });

  test("app に関数を渡すと、同じ env では作った app を使い回す", async () => {
    const signer = await createSigner();
    const workerEnv = { KEY: signer.publicKeyHex };
    let created = 0;
    const worker = createWorkerHandler<{ readonly KEY: string }>(
      () => {
        created += 1;
        return createDisact({ views: [] });
      },
      { publicKey: (e) => e.KEY },
    );

    await worker.fetch(await signer.ping(), workerEnv, createExecutionContext());
    await worker.fetch(await signer.ping(), workerEnv, createExecutionContext());

    expect(created).toBe(1);
  });
});
