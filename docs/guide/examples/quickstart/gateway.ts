import {
  createDisact,
  createGatewayHandler,
  createMemoryStateStore,
  type DiscordRestOptions,
  type GatewayHandler,
} from "disact";
import { Counter } from "./counter.tsx";

/**
 * Gateway で受け取った interaction を処理する handler を作る。rest（Discord API の呼び出し）はテストでモックに差し替える。
 */
export const createCounterGateway = (rest?: DiscordRestOptions): GatewayHandler => {
  // 常駐プロセスなので、state はメモリ上の store に置ける
  const app = createDisact({ views: [Counter], store: createMemoryStateStore(), rest });
  return createGatewayHandler(app, {
    commands: { counter: (_, { reply }) => reply(Counter, { initial: 0 }) },
    onError: (error) => console.error(error),
  });
};
