/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { describe, expect, test } from "vitest";
import { createDurableObjectStateStore, type DisactStateObject } from "./index.ts";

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
