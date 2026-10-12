import { createDurableObjectStateStore, type DisactStateObject } from "disact/cloudflare";
import { createBot } from "./app.tsx";

export { DisactStateObject } from "disact/cloudflare";

interface Env {
  readonly DISCORD_PUBLIC_KEY: string;
  readonly STATE: DurableObjectNamespace<DisactStateObject>;
}

export default {
  fetch: (request, env, ctx) => {
    const bot = createBot({
      publicKey: env.DISCORD_PUBLIC_KEY,
      store: createDurableObjectStateStore(env.STATE, { ttlMs: 24 * 60 * 60 * 1000 }),
    });
    return bot(request, { waitUntil: (promise) => ctx.waitUntil(promise) });
  },
} satisfies ExportedHandler<Env>;
