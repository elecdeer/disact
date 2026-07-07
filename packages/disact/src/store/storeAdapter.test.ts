import { describe, expect, it } from "vitest";
import { createMemoryStoreAdapter } from "./storeAdapter";

describe("createMemoryStoreAdapter", () => {
  it("should return undefined for missing key", async () => {
    const adapter = createMemoryStoreAdapter();
    await expect(adapter.get("missing")).resolves.toBeUndefined();
  });

  it("should roundtrip set/get", async () => {
    const adapter = createMemoryStoreAdapter();
    await adapter.set("key", "value");
    await expect(adapter.get("key")).resolves.toBe("value");
  });

  it("should delete a key", async () => {
    const adapter = createMemoryStoreAdapter();
    await adapter.set("key", "value");
    await adapter.delete("key");
    await expect(adapter.get("key")).resolves.toBeUndefined();
  });

  it("should initialize with initialEntries", async () => {
    const adapter = createMemoryStoreAdapter([
      ["a", "1"],
      ["b", "2"],
    ]);
    await expect(adapter.get("a")).resolves.toBe("1");
    await expect(adapter.get("b")).resolves.toBe("2");
  });

  it("should isolate two adapter instances", async () => {
    const adapterA = createMemoryStoreAdapter();
    const adapterB = createMemoryStoreAdapter();
    await adapterA.set("key", "A");
    await expect(adapterB.get("key")).resolves.toBeUndefined();
  });
});
