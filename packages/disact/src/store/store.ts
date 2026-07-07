import { createDefaultSerializer, type Serializer } from "../state/serializer";
import type { StoreAdapter } from "./storeAdapter";

/**
 * createStore のオプション
 */
export type CreateStoreOptions<T> = {
  /** バックエンドアダプター */
  adapter: StoreAdapter;
  /** アダプター上のキー。ユーザーID・メッセージIDなどを含めてスコープを表現する */
  key: string;
  /** アダプターが null/undefined を返した場合に使われる値 */
  defaultValue: T;
  /** カスタムシリアライザー（serialize/deserialize を両方指定した場合のみ有効。デフォルトは JSON） */
  serialize?: (value: T) => string;
  deserialize?: (str: string) => T;
};

/**
 * 型付き永続ストア。
 *
 * 重要: `useStoreState` はストアの「オブジェクト参照」をキャッシュのキーにする。
 * コンポーネント内（レンダリング中）で `createStore` を呼ぶと毎レンダリングで
 * 別ストアと見なされ、無限サスペンドループになる。モジュールスコープ、または
 * リクエストハンドラースコープ（interaction 由来のキーを組み込む場合）で作成すること。
 */
export type DisactStore<T> = {
  /** アダプター上のキー */
  readonly key: string;
  /** アダプターに値が存在しない場合に使われる値 */
  readonly defaultValue: T;
  /** アダプターから読み出してデシリアライズ。null/undefined の場合は defaultValue */
  get: () => Promise<T>;
  /** シリアライズしてアダプターへ書き込み */
  set: (value: T) => Promise<void>;
};

/**
 * 永続ストアを作成する
 *
 * @param options - アダプター・キー・デフォルト値・カスタムシリアライザー
 * @returns 型付きストア
 *
 * @example
 * ```typescript
 * const adapter = createMemoryStoreAdapter();
 * const counterStore = createStore({
 *   adapter,
 *   key: `counter:user:${userId}`,
 *   defaultValue: 0,
 * });
 * ```
 */
export const createStore = <T>(options: CreateStoreOptions<T>): DisactStore<T> => {
  const { adapter, key, defaultValue } = options;

  const serializer: Serializer<T> =
    options.serialize && options.deserialize
      ? { serialize: options.serialize, deserialize: options.deserialize }
      : createDefaultSerializer<T>();

  return {
    key,
    defaultValue,

    get: async (): Promise<T> => {
      const raw = await adapter.get(key);
      // 空文字列 "" は有効な保存値としてデシリアライズする
      if (raw === null || raw === undefined) {
        return defaultValue;
      }
      return serializer.deserialize(raw);
    },

    set: async (value: T): Promise<void> => {
      await adapter.set(key, serializer.serialize(value));
    },
  };
};
