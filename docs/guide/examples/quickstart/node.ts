import { createServer } from "node:http";
import {
  createBackgroundTasks,
  createDisact,
  createInteractionHandler,
  createMemoryStateStore,
} from "disact";
import { toNodeListener } from "disact/node";
import { Counter } from "./counter.tsx";

const app = createDisact({ views: [Counter], store: createMemoryStateStore() });
const handler = createInteractionHandler(app, {
  publicKey: process.env.DISCORD_PUBLIC_KEY ?? "",
  commands: { counter: (_, { reply }) => reply(Counter, { initial: 0 }) },
});

// 応答の後も続く処理を追跡し、終了時に待てるようにする
const tasks = createBackgroundTasks();
const server = createServer(toNodeListener(handler, { waitUntil: tasks.waitUntil }));
server.listen(3000);

process.on("SIGTERM", () => {
  server.close();
  void tasks.drain().then(() => process.exit(0));
});
