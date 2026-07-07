import { describe, expect, it, vi } from "vitest";
import { createStore } from "./store";
import { createMemoryStoreAdapter, type StoreAdapter } from "./storeAdapter";

describe("createStore", () => {
  it("should expose key and defaultValue", () => {
    const store = createStore({
      adapter: createMemoryStoreAdapter(),
      key: "counter",
      defaultValue: 0,
    });
    expect(store.key).toBe("counter");
    expect(store.defaultValue).toBe(0);
  });

  it("should roundtrip with default JSON serializer", async () => {
    const adapter = createMemoryStoreAdapter();
    const store = createStore({ adapter, key: "counter", defaultValue: 0 });

    await store.set(42);
    // アダプター層にはシリアライズ済み文字列が保存される
    await expect(adapter.get("counter")).resolves.toBe("42");
    await expect(store.get()).resolves.toBe(42);
  });

  it("should roundtrip object values", async () => {
    const adapter = createMemoryStoreAdapter();
    const store = createStore({
      adapter,
      key: "user",
      defaultValue: { name: "Guest", age: 0 },
    });

    await store.set({ name: "Jane", age: 30 });
    await expect(store.get()).resolves.toEqual({ name: "Jane", age: 30 });
  });

  it("should return defaultValue when adapter returns undefined", async () => {
    const store = createStore({
      adapter: createMemoryStoreAdapter(),
      key: "missing",
      defaultValue: "Guest",
    });
    await expect(store.get()).resolves.toBe("Guest");
  });

  it("should return defaultValue when adapter returns null", async () => {
    const nullAdapter: StoreAdapter = {
      get: () => Promise.resolve(null),
      set: () => Promise.resolve(),
      delete: () => Promise.resolve(),
    };
    const store = createStore({ adapter: nullAdapter, key: "k", defaultValue: 10 });
    await expect(store.get()).resolves.toBe(10);
  });

  it("should deserialize empty string instead of falling back to defaultValue", async () => {
    const adapter = createMemoryStoreAdapter([["k", ""]]);
    const store = createStore({
      adapter,
      key: "k",
      defaultValue: "default",
      serialize: (v: string) => v,
      deserialize: (s) => s,
    });
    await expect(store.get()).resolves.toBe("");
  });

  it("should use custom serializer when both serialize and deserialize are given", async () => {
    const adapter = createMemoryStoreAdapter();
    const store = createStore({
      adapter,
      key: "date",
      defaultValue: new Date(0),
      serialize: (d: Date) => String(d.getTime()),
      deserialize: (s) => new Date(Number(s)),
    });

    const date = new Date("2026-07-07T00:00:00Z");
    await store.set(date);
    await expect(adapter.get("date")).resolves.toBe(String(date.getTime()));
    await expect(store.get()).resolves.toEqual(date);
  });

  it("should fall back to JSON serializer when only one of serialize/deserialize is given", async () => {
    const adapter = createMemoryStoreAdapter();
    const store = createStore({
      adapter,
      key: "k",
      defaultValue: 0,
      serialize: (v: number) => `custom:${v}`,
      // deserialize 未指定 → JSON デフォルトにフォールバック
    });

    await store.set(1);
    await expect(adapter.get("k")).resolves.toBe("1");
  });

  it("should call adapter.get with the store key", async () => {
    const getSpy = vi.fn().mockResolvedValue(undefined);
    const adapter: StoreAdapter = {
      get: getSpy,
      set: () => Promise.resolve(),
      delete: () => Promise.resolve(),
    };
    const store = createStore({ adapter, key: "scoped:user:123", defaultValue: 0 });

    await store.get();
    expect(getSpy).toHaveBeenCalledWith("scoped:user:123");
  });
});
