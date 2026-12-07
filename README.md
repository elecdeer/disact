# disact

Discord のメッセージコンポーネント（Components V2）を、React 風の JSX と hooks で宣言的に書くためのライブラリです。

```tsx
export const Counter = defineView("counter", (props: { initial: number }) => {
  const [count, setCount] = useState(props.initial);
  return (
    <>
      <TextDisplay>現在の値: {count}</TextDisplay>
      <ActionRow>
        <Button style="primary" onClick={() => setCount((c) => c + 1)}>
          +1
        </Button>
      </ActionRow>
    </>
  );
});
```

- ボタンやセレクトメニューの操作を `onClick` などの handler で受け取り、`useState` の state を変えるとメッセージが描画し直されます
- 常駐プロセスは要りません。interaction が届くたびに、custom_id（または外部のストア）に保存した props と state からメッセージを描画し直して、押された部品の handler を探します。そのため Cloudflare Workers の HTTP Interactions で動きます。Node.js のサーバーや、Gateway で interaction を受け取る常駐 Bot でも使えます
- 処理が 3 秒の応答期限に間に合わなければ自動で defer し、続きを webhook での編集で反映します。`Suspense` で、データの取得を待たずに先に応答できます
- modal、ファイル添付、ページ送りのセレクトメニューなどの UI 部品、テスト用のライブラリ（`disact/testing`）、ブラウザで操作できるシミュレータがあります

## インストール

```bash
pnpm add disact
```

JSX を disact の JSX ランタイムで変換するよう、`tsconfig.json` に次の 2 つを設定します。

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "disact"
  }
}
```

## 最小の例

disact の Bot は、次の 3 段階で作ります。

1. `defineView` で、interaction をまたいで描画し直せるメッセージの単位（view）を定義する
2. `createDisact` に view を登録する
3. `createInteractionHandler` で、Discord から届く HTTP リクエストを処理する handler を作り、スラッシュコマンドと view を結びつける

view は冒頭の `Counter` です。`useState` の初期値は props だけから決まる値にしてください（理由は [hooks と state](docs/guide/02-state.md) で説明します）。

Cloudflare Workers のエントリでは、`disact/cloudflare` の `createWorkerHandler` で handler を作って export します。

```ts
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
```

`publicKey` は Developer Portal に表示されるアプリケーションの公開鍵で、handler はこれでリクエストの署名を検証します。Workers では secret などの env から読むので、env を受け取る関数で渡します。handler はモジュールの最上位で 1 回だけ作り、読み込んだ公開鍵も使い回します。Developer Portal の「Interactions Endpoint URL」に Worker の URL を設定すると、`/counter` コマンドにカウンターのメッセージで返信します。

スラッシュコマンドの登録は disact の対象外です。Discord API の `PUT /applications/{id}/commands` で登録してください（[サンプル Bot の登録スクリプト](examples/bot/scripts/register-commands.ts)）。

## 実行環境ごとの始め方

### Cloudflare Workers

上の例のとおり、`createWorkerHandler` の戻り値をそのまま default export します。リクエストの `env` を `publicKey` の関数に、`ctx.waitUntil` を応答の後の処理に渡します。`createInteractionHandler` を直接使う場合は、`handler(request, { env, waitUntil })` のように渡してください。

state を custom_id に収まらない量まで持つ view には、Durable Object に state を保存するストアを使います。`disact/cloudflare` の `DisactStateObject` と `createDurableObjectStateStore` の設定は、[hooks と state](docs/guide/02-state.md#durable-object-に保存する) で説明します。

### Node.js

`disact/node` の `toNodeListener` で、handler を `node:http` のサーバーにつなぎます。Workers の `ctx.waitUntil` の代わりに `createBackgroundTasks` で応答の後の処理を追跡し、終了時に待ちます。

```ts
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
```

常駐プロセスなので、`createMemoryStateStore` でメモリ上に state を保存できます。プロセスを再起動すると保存した state は消え、その view の古いメッセージを操作すると「期限切れ」になります。

`createInteractionHandler` は Web 標準の `Request` と `Response` を扱うので、Hono などのフレームワークのルートからも呼べます。

### Gateway（discord.js などの常駐 Bot）

常駐 Bot が Gateway で受け取った interaction は、`createGatewayHandler` で処理します。署名の検証や HTTP を通さず、最初の応答を REST の callback エンドポイントに送ります。コマンド・ボタン・modal の扱いは `createInteractionHandler` と同じです。

```ts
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
```

`handle` には discord-api-types の形の生の JSON（`APIInteraction`）を渡します。discord.js の `interactionCreate` で受け取る `Interaction` はクラスのインスタンスで、`toJSON()` も API の JSON とは形が違うため使えません。代わりに `raw` イベントで `INTERACTION_CREATE` パケットの `d` を渡します。

<!-- unchecked -->

```ts
import { Client, GatewayIntentBits } from "discord.js";
import { type GatewayDispatchPayload, GatewayDispatchEvents } from "discord-api-types/v10";

const gateway = createCounterGateway();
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

- discord.js は同じ interaction を `interactionCreate` でも通知します。disact が処理する interaction に `interaction.reply()` などで応答しないでください（応答は 1 回しかできません）。`handle` は、disact も `fallback` も処理しなかった interaction に対して `"unhandled"` を返すので、その場合だけ discord.js 側で応答します
- `@discordjs/core` を使う場合は、`client.on(GatewayDispatchEvents.InteractionCreate, ({ data }) => gateway.handle(data))` のように、受け取った `data` をそのまま渡せます
- callback と webhook は interaction token で認証するので、disact に Bot のトークンは要りません
- `handle` は例外を `onError`（省略時は `console.error`）に渡し、reject しません。結果は `"responded" | "unhandled" | "failed"` で返します

## ガイド

機能ごとの使い方は [docs/guide](docs/guide/README.md) にまとめています。

1. [コンポーネントと JSX](docs/guide/01-components.md)
2. [hooks と state](docs/guide/02-state.md)
3. [interaction の処理](docs/guide/03-interaction.md)
4. [応答と時間制限](docs/guide/04-response.md)
5. [Suspense と ErrorBoundary](docs/guide/05-suspense.md)
6. [modal](docs/guide/06-modal.md)
7. [ファイル添付](docs/guide/07-files.md)
8. [UI 部品](docs/guide/08-ui.md)
9. [テスト](docs/guide/09-testing.md)
10. [シミュレータ](docs/guide/10-simulator.md)

動くコードの全体は、Workers と Node.js の両方で動く[サンプル Bot](examples/bot/README.md) を見てください。

## 開発に参加する

開発環境の準備とコマンドは [CONTRIBUTING.md](CONTRIBUTING.md) にあります。設計の判断は [docs/design.md](docs/design.md) に記録しています。

## ライセンス

MIT
