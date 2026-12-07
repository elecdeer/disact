import { createDisact } from "disact";
import { createWorkerHandler } from "disact/cloudflare";
import { Counter } from "./counter.tsx";

interface Env {
  readonly DISCORD_PUBLIC_KEY: string;
}

const app = createDisact({ views: [Counter] });

// 公開鍵は env から読む。応答の後の処理（webhook での編集など）は ctx.waitUntil で続ける
export default createWorkerHandler<Env>(app, {
  publicKey: (env) => env.DISCORD_PUBLIC_KEY,
  commands: { counter: (_, { reply }) => reply(Counter, { initial: 0 }) },
}) satisfies ExportedHandler<Env>;
