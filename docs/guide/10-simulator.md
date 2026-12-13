# シミュレータ

シミュレータは、Discord API のモックとして動き、disact で作った Bot をブラウザから操作できる開発用のツールです。Bot は本番と同じコードのまま、公開鍵と Discord API の URL だけを差し替えて動かします。本物の Discord のアプリケーションやトンネルを用意せずに、Workers や Durable Object を含めて本番と同じ経路で確かめられます。

[テスト](09-testing.md)の `renderView` が view 単位で振る舞いを確かめるのに対して、シミュレータは HTTP の handler を含めた Bot 全体を、見た目を確かめながら手で操作するためのものです。

## できること

- スラッシュコマンドの実行、メッセージの表示、ボタン・セレクトメニュー・modal の操作
- 操作するユーザーの切り替え（`access` の確認）
- webhook での編集（`Suspense` の差し替え・`flush`・defer の後の更新）や、本人にだけ見えるメッセージの表示
- Bot とのやり取り（送った interaction と応答、Bot からの API の呼び出し）のログ
- 本物の Discord のような遅延の挿入
- custom_id の解読（view の名前・バージョン・埋め込まれた props と state）

## 使い方

シミュレータはこのリポジトリの [simulator](../../simulator) にあり、npm パッケージとしては公開していません。リポジトリを clone し、ルートで `pnpm install` と `vp run build` を実行してから使います。

1. 送り先の Bot の URL を `BOT_URL` で指定して起動する

   ```bash
   cd simulator
   BOT_URL=http://localhost:8787/ pnpm run dev
   ```

   起動すると、Bot に設定する環境変数（署名を検証する公開鍵と、Discord API の URL）が表示されます。

2. 表示された値を Bot に設定して起動する。Bot の側では、`createInteractionHandler` の `publicKey` と、`createDisact` と handler の `rest.baseUrl` を差し替えます

   ```bash
   # サンプル Bot を Node.js で動かす場合
   DISCORD_PUBLIC_KEY=... DISCORD_API_BASE_URL=http://localhost:4567/api/v10 PORT=3939 pnpm run dev:node
   ```

3. コマンドをシミュレータに登録する（`PUT /applications/{id}/commands` を受け付けます）

4. http://localhost:4567 を開き、入力欄に `/` を入れてコマンドを実行する

対応している Discord API、環境変数、未対応の機能は [simulator/README.md](../../simulator/README.md) にまとめています。
