# disact のサンプル Bot

同じソース（[src/app.tsx](src/app.tsx)）を、Cloudflare Workers と Node.js の両方で動かすサンプルです。

| コマンド      | 内容                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `/counter`    | ボタンで数を増減する。リセットは確認つき（`ConfirmButton`）                                                                  |
| `/prefecture` | 47 件の選択肢をページ送りで選ぶ（`PagedSelect`）                                                                             |
| `/profile`    | modal でプロフィールを編集する（`useModal`、本人にだけ表示）                                                                 |
| `/status`     | 時間のかかる取得を `Suspense` で先に表示し、取得の失敗を `ErrorBoundary` で再試行のボタンにする                              |
| `/dice`       | サイコロの結果を CSV ファイルで添付する（`<Message files>` と `File`）。振り直すと添付を差し替える                           |
| `/release`    | `Collapsible` で開閉できる項目と、`OverflowMenu` の操作を表示する。メニューから `ColorPickerField` の modal で枠の色を変える |

## 準備

1. リポジトリのルートで disact をビルドする

   ```bash
   pnpm install
   pnpm run build
   ```

2. Discord Developer Portal でアプリケーションを作り、次の値を控える
   - Application ID
   - Public Key
   - Bot Token

3. スラッシュコマンドを登録する

   ```bash
   DISCORD_APPLICATION_ID=... DISCORD_BOT_TOKEN=... pnpm run register
   ```

## Cloudflare Workers で動かす

```bash
echo "DISCORD_PUBLIC_KEY=..." > .dev.vars
pnpm run dev:worker
```

デプロイする場合は、公開鍵を secret に登録してからデプロイします。

```bash
pnpm exec wrangler secret put DISCORD_PUBLIC_KEY
pnpm run deploy:worker
```

`storage: "store"` を指定した view（`/profile`）の state は Durable Object（`DisactStateObject`）に保存し、最後の保存から 24 時間で削除します。それ以外の view は custom_id に埋め込みます。

## Node.js で動かす

```bash
DISCORD_PUBLIC_KEY=... PORT=3000 pnpm run dev:node
```

`storage: "store"` の view の state はメモリに保存するので、プロセスを再起動すると、その view の古いメッセージの操作は期限切れになります。

## Discord から届くようにする

Developer Portal の「Interactions Endpoint URL」に、Bot の URL を設定します。ローカルで試す場合は、`cloudflared tunnel --url http://localhost:8787` などで公開 URL を作って設定します。

## テスト

[src/app.test.tsx](src/app.test.tsx) は、`disact/testing` の `renderView` で view をテストする例です。Discord にも Bot のサーバーにもつながずに、表示されている文字やボタンのラベルで部品を探して操作し、表示の変化を確かめます。

```bash
# リポジトリのルートで
pnpm exec vp test --project examples
```

ブラウザで操作して確かめたい場合は、[シミュレータ](../../simulator/README.md)を使います。
