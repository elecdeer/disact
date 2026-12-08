import { createDisact, createInteractionHandler } from "disact";
import { Counter } from "./counter.tsx";

interface Env {
  readonly DISCORD_PUBLIC_KEY: string;
}

const app = createDisact({ views: [Counter] });

export default {
  fetch: (request, env, ctx) => {
    const handler = createInteractionHandler(app, {
      publicKey: env.DISCORD_PUBLIC_KEY,
      commands: { counter: (_, { reply }) => reply(Counter, { initial: 0 }) },
    });
    // 応答の後の処理（webhook での編集など）を ctx.waitUntil で続ける
    return handler(request, { waitUntil: (promise) => ctx.waitUntil(promise) });
  },
} satisfies ExportedHandler<Env>;
