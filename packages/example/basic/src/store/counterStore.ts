import { createMemoryStoreAdapter, createStore, type DisactStore } from "disact";

// モジュールスコープのインメモリアダプター: プロセス内で永続する
// （インタラクションごとに新しい DisactApp が作られても値が保持される）
//
// 本番では Cloudflare KV / Durable Object storage などのアダプターに差し替える:
//
// const createKVStoreAdapter = (kv: KVNamespace): StoreAdapter => ({
//   get: (key) => kv.get(key),
//   set: async (key, value) => {
//     await kv.put(key, value);
//   },
//   delete: async (key) => {
//     await kv.delete(key);
//   },
// });
const adapter = createMemoryStoreAdapter();

/**
 * ユーザーごとの永続カウンターストアを作成する
 *
 * ストアはリクエストハンドラースコープで作成し（interaction 由来のキーを
 * 組み込むため）、props 経由でコンポーネントへ渡す。
 *
 * @param userId - Discord ユーザーID
 */
export const createUserCounterStore = (userId: string): DisactStore<number> =>
  createStore({
    adapter,
    key: `counter:user:${userId}`,
    defaultValue: 0,
  });
