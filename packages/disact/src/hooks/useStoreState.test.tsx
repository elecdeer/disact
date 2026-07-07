/** @jsxImportSource .. */

import { ErrorBoundary, Suspense } from "@disact/engine";
import type { APIMessageComponentInteraction } from "discord-api-types/v10";
import { describe, expect, test, vi } from "vitest";
import { ActionRow } from "../components/core/ActionRow/ActionRow";
import { Button } from "../components/core/Button/Button";
import { Container } from "../components/core/Container/Container";
import { TextDisplay } from "../components/core/TextDisplay/TextDisplay";
import { createMemoryStoreAdapter, createStore, type StoreAdapter } from "../store";
import { testApp } from "../testing/testApp";
import { testAppHook } from "../testing/testAppHook";
import { waitFor } from "../testing";
import { useInteraction } from "./useInteraction";
import { useStoreState } from "./useStoreState";

const suspenseWrapper = ({ children }: { children: Parameters<typeof Suspense>[0]["children"] }) =>
  Suspense({ fallback: null, children });

describe("useStoreState", () => {
  describe("初期ロード", () => {
    test("アダプターに保存済みの値がロードされる", async () => {
      const adapter = createMemoryStoreAdapter([["counter", "5"]]);
      const store = createStore({ adapter, key: "counter", defaultValue: 0 });

      const { result } = await testAppHook(() => useStoreState(store), {
        wrapper: suspenseWrapper,
      });

      expect(result.current[0]).toBe(5);
    });

    test("アダプターに値がない場合は defaultValue が使われる", async () => {
      const store = createStore({
        adapter: createMemoryStoreAdapter(),
        key: "counter",
        defaultValue: 42,
      });

      const { result } = await testAppHook(() => useStoreState(store), {
        wrapper: suspenseWrapper,
      });

      expect(result.current[0]).toBe(42);
    });

    test("再レンダリングしてもロードは1回だけ実行される", async () => {
      const adapter = createMemoryStoreAdapter([["counter", "5"]]);
      const getSpy = vi.spyOn(adapter, "get");
      const store = createStore({ adapter, key: "counter", defaultValue: 0 });

      const { result, rerender } = await testAppHook(() => useStoreState(store), {
        wrapper: suspenseWrapper,
      });

      await rerender();
      await rerender();

      expect(result.current[0]).toBe(5);
      expect(getSpy).toHaveBeenCalledTimes(1);
    });

    test("カスタムシリアライザーがフック経由でも機能する", async () => {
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

      const { result } = await testAppHook(() => useStoreState(store), {
        wrapper: suspenseWrapper,
      });

      expect(result.current[0]).toEqual(date);
    });

    test("複数のストアを同一コンポーネントで使える", async () => {
      const adapter = createMemoryStoreAdapter([
        ["name", '"Jane"'],
        ["age", "30"],
      ]);
      const getSpy = vi.spyOn(adapter, "get");
      const nameStore = createStore({ adapter, key: "name", defaultValue: "Guest" });
      const ageStore = createStore({ adapter, key: "age", defaultValue: 0 });

      const { result } = await testAppHook(
        () => {
          const [name] = useStoreState(nameStore);
          const [age] = useStoreState(ageStore);
          return { name, age };
        },
        { wrapper: suspenseWrapper },
      );

      expect(result.current).toEqual({ name: "Jane", age: 30 });
      expect(getSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe("setter", () => {
    test("setter で値が更新されアダプターへ永続化される", async () => {
      const adapter = createMemoryStoreAdapter();
      const store = createStore({ adapter, key: "counter", defaultValue: 0 });

      const { result } = await testAppHook(() => useStoreState(store), {
        wrapper: suspenseWrapper,
      });

      await result.current[1](10);

      await waitFor(() => {
        expect(result.current[0]).toBe(10);
      });
      // アダプター層にはシリアライズ済み文字列が保存される
      await expect(adapter.get("counter")).resolves.toBe("10");
    });

    test("functional update は呼び出し時点の最新値を参照する", async () => {
      const adapter = createMemoryStoreAdapter();
      const store = createStore({ adapter, key: "counter", defaultValue: 0 });

      const { result } = await testAppHook(() => useStoreState(store), {
        wrapper: suspenseWrapper,
      });

      const [, setCount] = result.current;
      // 1回目を await せずに連続で呼んでも、2回目は楽観的更新後の値を参照する
      const first = setCount((prev) => prev + 1);
      const second = setCount((prev) => prev + 1);
      await Promise.all([first, second]);

      await waitFor(() => {
        expect(result.current[0]).toBe(2);
      });
      await expect(adapter.get("counter")).resolves.toBe("2");
    });

    test("useInteraction コールバックから setter を呼べる", async () => {
      const adapter = createMemoryStoreAdapter([["counter", "5"]]);
      const store = createStore({ adapter, key: "counter", defaultValue: 0 });

      const { result, clickButton } = await testAppHook(
        () => {
          const [count, setCount] = useStoreState(store);
          useInteraction<APIMessageComponentInteraction>(async (interaction) => {
            if (interaction.data.custom_id === "increment") {
              await setCount((prev) => prev + 1);
            }
          });
          return count;
        },
        { wrapper: suspenseWrapper },
      );

      expect(result.current).toBe(5);

      await clickButton("increment");

      await waitFor(() => {
        expect(result.current).toBe(6);
      });
      await expect(adapter.get("counter")).resolves.toBe("6");
    });

    test("永続化が失敗すると reject が伝播し、キャッシュは楽観値のまま残る", async () => {
      const adapter: StoreAdapter = {
        get: () => Promise.resolve(undefined),
        set: () => Promise.reject(new Error("write failed")),
        delete: () => Promise.resolve(),
      };
      const store = createStore({ adapter, key: "counter", defaultValue: 0 });

      const { result } = await testAppHook(() => useStoreState(store), {
        wrapper: suspenseWrapper,
      });

      await expect(result.current[1](1)).rejects.toThrow("write failed");

      // ロールバックは行わない（楽観値が残る）
      await waitFor(() => {
        expect(result.current[0]).toBe(1);
      });
    });
  });

  describe("コンポーネントレベル", () => {
    test("ロードが遅い場合、fallback がコミットされた後に本来の内容がコミットされる", async () => {
      const { promise, resolve } = Promise.withResolvers<string | undefined>();
      const adapter: StoreAdapter = {
        get: () => promise,
        set: () => Promise.resolve(),
        delete: () => Promise.resolve(),
      };
      const store = createStore({ adapter, key: "message", defaultValue: "none" });

      const Reader = () => {
        const [message] = useStoreState(store);
        return <TextDisplay>{message}</TextDisplay>;
      };

      const { current } = await testApp(
        <Container>
          <Suspense fallback={<TextDisplay>Loading...</TextDisplay>}>
            <Reader />
          </Suspense>
        </Container>,
      );

      // 初回コミットは fallback
      expect(current.payload).toEqual([
        {
          type: 17,
          components: [{ type: 10, content: "Loading..." }],
        },
      ]);

      resolve('"Hello"');

      await waitFor(() => {
        expect(current.history).toHaveLength(2);
      });

      expect(current.payload).toEqual([
        {
          type: 17,
          components: [{ type: 10, content: "Hello" }],
        },
      ]);
    });

    test("同一ストアを共有する複数コンポーネントはロード1回・setter で全箇所更新される", async () => {
      const adapter = createMemoryStoreAdapter([["counter", "0"]]);
      const getSpy = vi.spyOn(adapter, "get");
      const store = createStore({ adapter, key: "counter", defaultValue: 0 });

      const Reader = () => {
        const [count] = useStoreState(store);
        return <TextDisplay>Reader: {count}</TextDisplay>;
      };

      const Writer = () => {
        const [count, setCount] = useStoreState(store);
        useInteraction<APIMessageComponentInteraction>(async (interaction) => {
          if (interaction.data.custom_id === "increment") {
            await setCount((prev) => prev + 1);
          }
        });
        return (
          <>
            <TextDisplay>Writer: {count}</TextDisplay>
            <ActionRow>
              <Button customId="increment" style="primary">
                +1
              </Button>
            </ActionRow>
          </>
        );
      };

      const { current, clickButton } = await testApp(
        <Container>
          <Suspense fallback={<TextDisplay>Loading...</TextDisplay>}>
            <Reader />
            <Writer />
          </Suspense>
        </Container>,
      );

      expect(getSpy).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(current.payload)).toContain("Reader: 0");
      expect(JSON.stringify(current.payload)).toContain("Writer: 0");

      await clickButton("increment");

      await waitFor(() => {
        expect(JSON.stringify(current.payload)).toContain("Reader: 1");
        expect(JSON.stringify(current.payload)).toContain("Writer: 1");
      });
    });

    test("ロード失敗は ErrorBoundary で捕捉できる", async () => {
      const adapter: StoreAdapter = {
        get: () => Promise.reject(new Error("load failed")),
        set: () => Promise.resolve(),
        delete: () => Promise.resolve(),
      };
      const store = createStore({ adapter, key: "k", defaultValue: 0 });

      const Reader = () => {
        const [count] = useStoreState(store);
        return <TextDisplay>Count: {count}</TextDisplay>;
      };

      const { current } = await testApp(
        <Container>
          <ErrorBoundary fallback={(error) => <TextDisplay>Error: {error.message}</TextDisplay>}>
            <Suspense fallback={<TextDisplay>Loading...</TextDisplay>}>
              <Reader />
            </Suspense>
          </ErrorBoundary>
        </Container>,
      );

      await waitFor(() => {
        expect(JSON.stringify(current.payload)).toContain("Error: load failed");
      });
    });
  });
});
