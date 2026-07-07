/**
 * 永続ストアのバックエンドインターフェース。
 *
 * シリアライズ済みの文字列のみを扱う（値のシリアライズ/デシリアライズは
 * `createStore` 層の責務）。Cloudflare Workers KV / Durable Object storage /
 * Redis / DB などをこの形に薄くラップして差し替えられる。
 *
 * @example Cloudflare Workers KV アダプター
 * ```typescript
 * const createKVStoreAdapter = (kv: KVNamespace): StoreAdapter => ({
 *   get: (key) => kv.get(key), // string | null
 *   set: async (key, value) => {
 *     await kv.put(key, value);
 *   },
 *   delete: async (key) => {
 *     await kv.delete(key);
 *   },
 * });
 * ```
 *
 * @example Cloudflare Durable Object storage アダプター
 * ```typescript
 * const createDOStoreAdapter = (storage: DurableObjectStorage): StoreAdapter => ({
 *   get: (key) => storage.get<string>(key), // string | undefined
 *   set: (key, value) => storage.put(key, value),
 *   delete: async (key) => {
 *     await storage.delete(key);
 *   },
 * });
 * ```
 */
export type StoreAdapter = {
  /** キーに対応する値を取得。存在しない場合は null または undefined を返す */
  get: (key: string) => Promise<string | null | undefined>;
  /** キーに値を保存 */
  set: (key: string, value: string) => Promise<void>;
  /** キーを削除 */
  delete: (key: string) => Promise<void>;
};

/**
 * 開発・テスト用のインメモリアダプター。
 *
 * モジュールスコープに置けばプロセス内で永続する（プロセス再起動で消える）。
 * 本番では Cloudflare KV / Durable Object storage などのアダプターに差し替える。
 *
 * @param initialEntries - 初期エントリ（主にテスト用）
 * @returns インメモリの StoreAdapter
 */
export const createMemoryStoreAdapter = (
  initialEntries?: Iterable<readonly [string, string]>,
): StoreAdapter => {
  const map = new Map<string, string>(initialEntries);

  return {
    get: (key) => Promise.resolve(map.get(key)),
    set: (key, value) => {
      map.set(key, value);
      return Promise.resolve();
    },
    delete: (key) => {
      map.delete(key);
      return Promise.resolve();
    },
  };
};
