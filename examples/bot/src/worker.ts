import {
  createDurableObjectStateStore,
  createWorkerHandler,
  type DisactStateObject,
} from "disact/cloudflare";
import { commands, createBotApp } from "./app.tsx";

export { DisactStateObject } from "disact/cloudflare";

interface Env {
  readonly DISCORD_PUBLIC_KEY: string;
  /** シミュレータを使うときに、その Discord API の URL を設定する */
  readonly DISCORD_API_BASE_URL?: string;
  readonly STATE: DurableObjectNamespace<DisactStateObject>;
}

// store は env の binding から作るので、app を作る関数を渡す（env ごとに 1 回だけ呼ばれる）
export default createWorkerHandler<Env>(
  (env) =>
    createBotApp({
      store: createDurableObjectStateStore(env.STATE, { ttlMs: 24 * 60 * 60 * 1000 }),
      apiBaseUrl: env.DISCORD_API_BASE_URL,
    }),
  {
    publicKey: (env) => env.DISCORD_PUBLIC_KEY,
    commands,
    onError: (error) => console.error(error),
  },
) satisfies ExportedHandler<Env>;
