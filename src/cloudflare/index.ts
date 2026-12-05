/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from "cloudflare:workers";
import { parseSnapshot } from "../runtime/custom-id.ts";
import type { StateStore } from "../runtime/store.ts";

const VIEW_KEY = "view";

/** Durable Object に保存する形。RPC の型変換が再帰型で深くなりすぎないよう、snapshot は JSON 文字列で受け渡す */
interface StoredRecord {
  readonly snapshot: string;
  readonly revision: number;
}

/**
 * view の状態を 1 つ保存する Durable Object。メッセージ 1 つにつき 1 つ使う。
 * 同じメッセージへの操作は同じオブジェクトで直列に処理されるため、revision の比較と保存が競合しない。
 *
 * Durable Object は DurableObject を継承した class で定義する必要があるため、class で書いている。
 *
 * @example
 * // worker のエントリで export し、wrangler の設定で binding と migration を登録する
 * export { DisactStateObject } from "disact/cloudflare";
 */
export class DisactStateObject extends DurableObject {
  /**
   * 保存されている view の状態を返す。
   */
  async load(): Promise<StoredRecord | undefined> {
    return this.ctx.storage.get<StoredRecord>(VIEW_KEY);
  }

  /**
   * revision が一致するときだけ保存する。ttlMs を指定すると、その時間後に削除する。
   */
  async save(
    snapshot: string,
    expectedRevision: number | null,
    ttlMs: number | undefined,
  ): Promise<boolean> {
    const current = await this.ctx.storage.get<StoredRecord>(VIEW_KEY);
    if ((current?.revision ?? null) !== expectedRevision) return false;
    const next: StoredRecord = { snapshot, revision: (current?.revision ?? 0) + 1 };
    await this.ctx.storage.put(VIEW_KEY, next);
    if (ttlMs !== undefined) await this.ctx.storage.setAlarm(Date.now() + ttlMs);
    return true;
  }

  /**
   * 保存期限が来たら状態を削除する。
   */
  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

export interface DurableObjectStateStoreOptions {
  /** 最後に保存してから削除するまでの時間。省略時は削除しない */
  readonly ttlMs?: number;
}

/**
 * DisactStateObject に保存する StateStore を作る。instance ID ごとに別の Durable Object を使う。
 */
export const createDurableObjectStateStore = (
  namespace: DurableObjectNamespace<DisactStateObject>,
  options: DurableObjectStateStoreOptions = {},
): StateStore => ({
  load: async (instanceId) => {
    const record = await namespace.getByName(instanceId).load();
    if (record === undefined) return undefined;
    const snapshot = parseSnapshot(record.snapshot);
    return snapshot === undefined ? undefined : { snapshot, revision: record.revision };
  },
  save: (instanceId, snapshot, expectedRevision) =>
    namespace.getByName(instanceId).save(JSON.stringify(snapshot), expectedRevision, options.ttlMs),
});
