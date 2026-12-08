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

- ボタンやセレクトメニューの操作は、`onClick` などの handler で受け取ります。handler で `useState` の state を変えると、disact がメッセージを描画し直します
- 常駐プロセスが無くても動くので、Cloudflare Workers の HTTP Interactions で使えます。disact はコンポーネントのツリーをメモリに残さず、interaction が届くたびに、custom_id（または外部のストア）に保存した props と state からメッセージを描画し直して、押された部品の handler を探すためです。Node.js のサーバーや、Gateway で interaction を受け取る常駐 Bot でも使えます
- 処理が 3 秒の応答期限に間に合わないときは自動で defer し、処理が終わったら webhook でメッセージを編集します。`Suspense` を使うと、データの取得を待たずに、取得できた部分から先に応答できます
- そのほか、modal、ファイル添付、ページ送りのセレクトメニューなどの UI 部品、テスト用のライブラリ（`disact/testing`）、Bot をブラウザから操作できるシミュレータがあります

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

view には冒頭の `Counter` を使います。`useState` の初期値は、props だけから決まる値にします（理由は [hooks と state](docs/guide/02-state.md#初期値の制約) で説明します）。

Cloudflare Workers のエントリでは、次のように handler を作ります。

```ts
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
```

`publicKey` は Developer Portal に表示されるアプリケーションの公開鍵で、handler はこれでリクエストの署名を検証します。

Developer Portal の「Interactions Endpoint URL」に Worker の URL を設定し、`/counter` コマンドを登録すると、Bot がカウンターのメッセージで返信するようになります。スラッシュコマンドの登録は disact の対象外なので、Discord API の `PUT /applications/{id}/commands` で登録します（[サンプル Bot の登録スクリプト](examples/bot/scripts/register-commands.ts)）。

## 実行環境ごとの始め方

### Cloudflare Workers

上の例のとおり、`createInteractionHandler` が返す関数に `Request` と `ctx.waitUntil` を渡します。

custom_id に収まらない量の state を持つ view には、Durable Object に state を保存するストアを使います。`disact/cloudflare` の `DisactStateObject` と `createDurableObjectStateStore` の設定は、[hooks と state](docs/guide/02-state.md#durable-object-に保存する) で説明します。

### Node.js

`disact/node` の `toNodeListener` で、handler を `node:http` のサーバーにつなぎます。Workers の `ctx.waitUntil` に当たるものとして、`createBackgroundTasks` で応答の後の処理を追跡し、プロセスを終える前にそれらの完了を待ちます。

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

常駐プロセスなので、`createMemoryStateStore` でメモリ上に state を保存できます。ただし、プロセスを再起動すると保存した state は消えるので、再起動の前に送ったメッセージを操作すると「期限切れ」になります。

`createInteractionHandler` は Web 標準の `Request` と `Response` を扱うので、Hono などのフレームワークのルートからも呼べます。

### Gateway（discord.js などの常駐 Bot）

常駐 Bot が Gateway で受け取った interaction は、`createGatewayHandler` で処理します。コマンド・ボタン・modal の扱いは `createInteractionHandler` と同じで、違うのは最初の応答の返し方です。HTTP のリクエストを受けないので署名の検証は行わず、最初の応答を HTTP のレスポンスではなく REST の callback エンドポイントに送ります。

```ts
/**
 * Gateway で受け取った interaction を処理する handler を作る。rest はテストでモックに差し替える。
 */
export const createCounterGateway = (rest?: DiscordRestOptions): GatewayHandler => {
  // 常駐プロセスなので、state はメモリ上の store に置ける
  const app = createDisact({ views: [Counter], store: createMemoryStateStore(), rest });
  return createGatewayHandler(app, {
    rest,
    commands: { counter: (_, { reply }) => reply(Counter, { initial: 0 }) },
    onError: (error) => console.error(error),
  });
};
```

`handle` には、discord-api-types の形の生の JSON（`APIInteraction`）を渡します。discord.js の `interactionCreate` で受け取る `Interaction` はクラスのインスタンスで、`toJSON()` の結果も API の JSON とは形が違うので、どちらも `handle` には渡せません。代わりに、`raw` イベントで受け取る `INTERACTION_CREATE` パケットの `d` を渡します。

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

- discord.js は同じ interaction を `interactionCreate` でも通知します。interaction への最初の応答は 1 回しかできないので、disact が処理した interaction に `interaction.reply()` などで応答すると失敗します。`handle` は、disact も `fallback` も処理しなかった interaction に `"unhandled"` を返すので、その場合だけ discord.js 側で応答します
- `@discordjs/core` を使う場合は、`client.on(GatewayDispatchEvents.InteractionCreate, ({ data }) => gateway.handle(data))` のように、受け取った `data` をそのまま渡せます
- callback と webhook は interaction token で認証するので、disact に Bot のトークンは要りません
- `handle` が返す Promise は reject しません。処理の結果は `"responded" | "unhandled" | "failed"` で返し、例外は `onError`（省略時は `console.error`）に渡します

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

Bot 全体のコードは、Workers と Node.js の両方で動く[サンプル Bot](examples/bot/README.md) にあります。

## 開発に参加する

開発環境の準備とコマンドは [CONTRIBUTING.md](CONTRIBUTING.md) にあります。設計の判断は [docs/design.md](docs/design.md) に記録しています。

## ライセンス

MIT
