import { createServer } from "node:http";
import { createBackgroundTasks, createInteractionHandler, createMemoryStateStore } from "disact";
import { toNodeListener } from "disact/node";
import { commands, createBotApp } from "./app.tsx";

const publicKey = process.env.DISCORD_PUBLIC_KEY;
if (publicKey === undefined) {
  throw new Error("環境変数 DISCORD_PUBLIC_KEY を設定してください");
}
const port = Number(process.env.PORT ?? 3000);

const tasks = createBackgroundTasks();
const app = createBotApp({
  store: createMemoryStateStore(),
  // シミュレータを使うときは、その Discord API の URL を設定する
  apiBaseUrl: process.env.DISCORD_API_BASE_URL,
});
const bot = createInteractionHandler(app, {
  publicKey,
  commands,
  onError: (error) => console.error(error),
});
const server = createServer(toNodeListener(bot, { waitUntil: tasks.waitUntil }));

server.listen(port, () => {
  console.log(`http://localhost:${port} で待ち受けています`);
});

// 終了時は、応答の後も続いている処理（webhook での更新など）を待ってから終える
process.on("SIGTERM", () => {
  server.close();
  void tasks.drain().then(() => process.exit(0));
});
