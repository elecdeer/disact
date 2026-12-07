/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from "cloudflare:workers";
import {
  createInteractionHandler,
  type InteractionHandler,
  type InteractionHandlerOptions,
} from "../http/handler.ts";
import type { Disact } from "../runtime/app.ts";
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

/** Workers のエントリで default export する handler（ExportedHandler の fetch だけを持つ） */
export interface WorkerHandler<Env> {
  readonly fetch: (request: Request, env: Env, ctx: ExecutionContext) => Promise<Response>;
}

/**
 * Discord の HTTP Interactions を受け取る、Workers のエントリの handler を作る。
 * 応答の後も続く処理は ctx.waitUntil に渡し、publicKey の関数には env を渡す。
 *
 * app に関数を渡すと、env から app を作る（Durable Object の store など、env の binding が要る場合）。
 * 作った app と handler は env ごとに覚えて使い回すので、リクエストごとに作り直さない。
 *
 * @example
 * export default createWorkerHandler<Env>(app, {
 *   publicKey: (env) => env.DISCORD_PUBLIC_KEY,
 *   commands: { counter: (_, { reply }) => reply(Counter, { initial: 0 }) },
 * });
 */
export const createWorkerHandler = <Env extends object>(
  app: Disact | ((env: Env) => Disact),
  options: InteractionHandlerOptions<Env>,
): WorkerHandler<Env> => {
  // app を直接渡されたら、env によらず 1 つの handler を使う
  const shared = typeof app === "function" ? undefined : createInteractionHandler(app, options);
  // env のオブジェクトはふつう isolate の中で同じものが渡される。違うものが来ても、作り直すだけで動きは変わらない
  const handlers = new WeakMap<Env, InteractionHandler<Env>>();

  /**
   * env に対応する handler を返す。無ければ作る。
   */
  const handlerFor = (env: Env): InteractionHandler<Env> => {
    if (shared !== undefined) return shared;
    const cached = handlers.get(env);
    if (cached !== undefined) return cached;
    // shared が undefined のとき、app は関数
    const created = createInteractionHandler(typeof app === "function" ? app(env) : app, options);
    handlers.set(env, created);
    return created;
  };

  return {
    fetch: (request, env, ctx) =>
      handlerFor(env)(request, { env, waitUntil: (promise) => ctx.waitUntil(promise) }),
  };
};
