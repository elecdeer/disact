# disact

Discord のメッセージコンポーネント（Components V2）を、React 風の JSX と hooks で宣言的に書くためのライブラリです。

- 主なターゲットは Cloudflare Workers / Durable Objects（HTTP Interactions）です。Node.js でも動作します
- interaction ごとに state からツリーを再描画し、handler を特定する方式なので、常駐プロセスは不要です

> 現在、ゼロから作り直している途中です。

## Gateway（discord.js など）で使う

常駐 Bot が Gateway で受け取った interaction は、`createGatewayHandler` で処理します。署名の検証や HTTP を通さず、最初の応答を REST の callback エンドポイントに送ります。コマンド・ボタン・modal・fallback の扱いは `createInteractionHandler` と同じです。

`handle` には discord-api-types の形の生の JSON（`APIInteraction`）を渡します。discord.js の `interactionCreate` で受け取る `Interaction` はクラスのインスタンスで、`toJSON()` も API の JSON とは形が違うため使えません。代わりに `raw` イベントで `INTERACTION_CREATE` パケットの `d` を渡します。

```ts
import { Client, GatewayIntentBits } from "discord.js";
import { type GatewayDispatchPayload, GatewayDispatchEvents } from "discord-api-types/v10";
import { createDisact, createGatewayHandler, createMemoryStateStore } from "disact";
import { Counter } from "./counter.tsx"; // defineView で定義した view

// 常駐プロセスなので、state はメモリ上の store に置ける
const app = createDisact({ views: [Counter], store: createMemoryStateStore() });
const gateway = createGatewayHandler(app, {
  commands: { counter: (_, { reply }) => reply(Counter, { initial: 0 }) },
  onError: (error) => console.error(error),
});

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.on("raw", (packet: GatewayDispatchPayload) => {
  if (packet.t === GatewayDispatchEvents.InteractionCreate) void gateway.handle(packet.d);
});
await client.login(process.env.DISCORD_TOKEN);

// 終了時は、応答の後も続いている処理（webhook での更新など）を待ってから終える
process.on("SIGTERM", () => {
  void client.destroy();
  void gateway.drain().then(() => process.exit(0));
});
```

- discord.js は同じ interaction を `interactionCreate` でも通知します。disact が処理する interaction に `interaction.reply()` などで応答しないでください（応答は 1 回しかできません）。`handle` は disact も `fallback` も処理しなかったときに `"unhandled"` を返します
- `@discordjs/core` を使う場合は、`client.on(GatewayDispatchEvents.InteractionCreate, ({ data }) => gateway.handle(data))` のように、受け取った `data` をそのまま渡せます
- callback と webhook は interaction token で認証するので、disact に Bot のトークンは要りません

## 開発

```bash
pnpm install
vp run check
vp run test
vp run build
```

コミット時に、ステージしたファイルに `vp check --fix` を実行する git hook を使います。clone した後に一度だけ有効にしてください。

```bash
vp hooks enable
```

worktree では `vp hooks` が使えないため、worktree ごとに次のように設定します。

```bash
git config extensions.worktreeConfig true
git config --worktree core.hooksPath .vite-hooks
```
