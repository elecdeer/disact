import type { DisactStore } from "./store";

/**
 * useStoreState 用のコンテキストフィールド型。
 *
 * フック側で遅延初期化されるため、disactApp 側での初期化は不要。
 * preRender ではリセットされず、connect 単位（アプリインスタンス単位）で
 * キャッシュが維持される。
 */
export type StoreContext = {
  /** ロード済みの値（store のオブジェクト参照 → デシリアライズ済みの値） */
  __storeValues?: Map<DisactStore<unknown>, unknown>;
  /** ロード中の Promise（重複ロード防止用） */
  __storeLoadPromises?: Map<DisactStore<unknown>, Promise<unknown>>;
  [key: string]: unknown;
};
