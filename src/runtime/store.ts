import type { ViewSnapshot } from "./custom-id.ts";

/** store に保存した view の状態 */
export interface StoredView {
  readonly snapshot: ViewSnapshot;
  /** 保存するたびに増える番号。同時に来た操作の競合を検出するのに使う */
  readonly revision: number;
}

/**
 * custom_id に収まらない view の状態を保存する場所。
 */
export interface StateStore {
  load(instanceId: string): Promise<StoredView | undefined>;
  /**
   * 保存されている revision が expectedRevision と一致するときだけ保存する（compare-and-set）。
   * expectedRevision が null なら、まだ保存されていないときだけ保存する。
   * 保存できたら true、競合したら false を返す。
   */
  save(
    instanceId: string,
    snapshot: ViewSnapshot,
    expectedRevision: number | null,
  ): Promise<boolean>;
}

/**
 * メモリ上に保存する StateStore。常駐サーバーやテスト向けで、プロセスが終わると消える。
 */
export class MemoryStateStore implements StateStore {
  readonly #views = new Map<string, StoredView>();

  async load(instanceId: string): Promise<StoredView | undefined> {
    return this.#views.get(instanceId);
  }

  async save(
    instanceId: string,
    snapshot: ViewSnapshot,
    expectedRevision: number | null,
  ): Promise<boolean> {
    const current = this.#views.get(instanceId);
    if ((current?.revision ?? null) !== expectedRevision) return false;
    this.#views.set(instanceId, { snapshot, revision: (current?.revision ?? 0) + 1 });
    return true;
  }
}
