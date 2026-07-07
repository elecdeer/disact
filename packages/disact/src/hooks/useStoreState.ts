import { getCurrentContext, use } from "@disact/engine";
import type { DisactStore } from "../store/store";
import type { StoreContext } from "../store/storeContext";
import { useRerender } from "./useRerender";

/**
 * useStoreState の setter の型
 */
export type SetStoreState<T> = (value: T | ((prev: T) => T)) => Promise<void>;

/**
 * 永続ストア（外部ストレージ）の値を読み書きするフック
 *
 * 初回レンダリング時に値がまだロードされていない場合、ロード Promise を throw する
 * （Suspense ベースの非同期ロード）。そのため **`<Suspense>` の祖先が必須**。
 * Suspense がない場合はレンダリングストリームがエラーになり、
 * `connect()` / `handleInteraction()` が解決しなくなるため注意。
 *
 * - ストアは「オブジェクト参照」で識別される。コンポーネント内で `createStore` を
 *   呼ぶと毎レンダリングで別ストア扱いになり無限サスペンドループになるため、
 *   モジュールスコープまたはリクエストハンドラースコープで作成すること。
 * - ロードがエンジンの idleTimeout（100ms）以内に完了しない場合、いったん Suspense の
 *   fallback が Discord にコミットされ、完了後に本来の内容が再コミットされる。
 * - 値は connect() 単位（アプリインスタンス単位）でキャッシュされる。同一ストアを
 *   複数コンポーネントで使うと同じ値を共有し、setter はすべての使用箇所を更新する。
 * - ロード失敗（Promise の reject）はエラーとして再 throw される。`<ErrorBoundary>` で
 *   捕捉すること（`<ErrorBoundary>` の内側に `<Suspense>` を置く構成を推奨）。
 *   捕捉しない場合はストリームがエラー終了する。
 * - setter は楽観的更新: キャッシュを即時更新して再レンダリングを要求した後、
 *   アダプターへの書き込みを await する。書き込み失敗時は reject が呼び出し元へ
 *   伝播し、キャッシュは楽観値のまま残る（ロールバックは行わない）。
 * - setter はレンダリング中に呼ばないこと（useInteraction コールバックなどから呼ぶ）。
 *
 * @param store - createStore で作成した永続ストア
 * @returns [現在の値, setter]
 *
 * @example
 * ```tsx
 * // ストアはコンポーネント外で作成する
 * const counterStore = createStore({
 *   adapter,
 *   key: `counter:user:${userId}`,
 *   defaultValue: 0,
 * });
 *
 * const Counter = () => {
 *   const [count, setCount] = useStoreState(counterStore);
 *
 *   useInteraction<APIMessageComponentInteraction>(async (interaction) => {
 *     if (interaction.data.custom_id === "increment") {
 *       await setCount((prev) => prev + 1);
 *     }
 *   });
 *
 *   return (
 *     <>
 *       <TextDisplay>Count: {count}</TextDisplay>
 *       <ActionRow>
 *         <Button customId="increment" style="primary">+1</Button>
 *       </ActionRow>
 *     </>
 *   );
 * };
 *
 * // 使用側は Suspense で包む
 * <Suspense fallback={<TextDisplay>Loading...</TextDisplay>}>
 *   <Counter />
 * </Suspense>
 * ```
 */
export const useStoreState = <T>(store: DisactStore<T>): [T, SetStoreState<T>] => {
  const context = getCurrentContext<StoreContext>();
  const rerender = useRerender();

  // Map のキーとしてのみ使うため unknown へキャストする
  // （DisactStore<T> は set(value: T) を持つため T について invariant）
  const storeKey = store as unknown as DisactStore<unknown>;

  if (!context.__storeValues) {
    context.__storeValues = new Map();
  }
  if (!context.__storeLoadPromises) {
    context.__storeLoadPromises = new Map();
  }
  const values = context.__storeValues;
  const loadPromises = context.__storeLoadPromises;

  let value: T;
  if (values.has(storeKey)) {
    value = values.get(storeKey) as T;
  } else {
    let loadPromise = loadPromises.get(storeKey);
    if (loadPromise === undefined) {
      loadPromise = store.get();
      loadPromises.set(storeKey, loadPromise);
    }
    // pending → Promise を throw（Suspense が捕捉）
    // rejected → reason を throw（ErrorBoundary が捕捉）
    // fulfilled → 値を返す
    value = use(loadPromise) as T;
    values.set(storeKey, value);
    loadPromises.delete(storeKey);
  }

  const setStoreState: SetStoreState<T> = async (next) => {
    // レンダリング時のクロージャ値ではなく、呼び出し時点の最新値を参照する
    const prev = values.has(storeKey) ? (values.get(storeKey) as T) : store.defaultValue;
    const resolved = typeof next === "function" ? (next as (prev: T) => T)(prev) : next;

    // 楽観的更新（同期）
    values.set(storeKey, resolved);
    rerender();

    // 永続化。reject は呼び出し元へ伝播する
    await store.set(resolved);
  };

  return [value, setStoreState];
};
