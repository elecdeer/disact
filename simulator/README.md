# disact シミュレータ

Discord API のモックとして動き、disact で作った Bot をブラウザから操作できるシミュレータです。Bot は本番と同じコードのまま、公開鍵と Discord API の URL だけを差し替えて動かします。

- スラッシュコマンドの実行、メッセージ（Components V2）の表示、ボタン・セレクトメニュー・modal の操作ができます
- 操作するユーザーを切り替えられるので、「実行した本人以外は操作できない」といった動作も確かめられます
- webhook での編集（Suspense の差し替え・flush・defer の後の更新）や、本人にだけ見えるメッセージも、本物の Discord と同じ流れで反映されます
- Bot とのやり取り（送った interaction と応答、Bot からの API 呼び出し）を、色付きの JSON のログで確認できます。ログは操作ごとにまとめ、HTTP のステータスとかかった時間を表示します。メッセージにマウスを乗せて「ログ」を押すと、そのメッセージに関わる操作だけに絞り込めます
- Bot がエラーを返したり 3 秒以内に応答しなかったりしたら、本物の Discord と同じようにチャンネルにも表示します
- 本物の Discord のような遅延を入れられます。左の欄の「遅延」で、操作してから Bot に interaction が届くまでの時間と、Bot が呼んだ Discord API が応答するまでの時間を、範囲（この中からランダムに選びます）で設定します。「Discord 相当」「遅い回線」のプリセットもあります。Bot の応答を待っている間は、本物の Discord と同じく、押したボタンやセレクトメニューを読み込み中にし、コマンドは「送信中」と表示し、modal は開いたまま送信中にします
- custom_id を解読して、view の名前・バージョン・埋め込まれた props と state を確認できます。ログの `custom_id` を押すか、メッセージのボタンやセレクトメニューを右クリックするか、右のパネルに貼り付けて開きます

## 使い方

1. シミュレータを起動する（送り先の Bot の URL を `BOT_URL` で指定します）

   ```bash
   cd simulator
   BOT_URL=http://localhost:8787/ pnpm run dev
   ```

   起動すると、Bot に設定する環境変数が表示されます。署名用の鍵は `.disact-simulator/key.pem` に、登録されたコマンドと遅延の設定は `.disact-simulator/` の `commands.json`・`latency.json` に保存し、次回以降も同じものを使います。

   シミュレータは Vite のプラグインとして動くので、UI のビルドを確かめたいときは `pnpm run build` のあとに `pnpm run preview` で同じように起動できます。

2. 表示された環境変数を設定して Bot を起動する（サンプル Bot の場合）

   ```bash
   # Workers: examples/bot/.dev.vars に書いてから
   pnpm run dev:worker

   # Node.js
   DISCORD_PUBLIC_KEY=... DISCORD_API_BASE_URL=http://localhost:4567/api/v10 PORT=3939 pnpm run dev:node
   ```

3. コマンドをシミュレータに登録する（Bot トークンは何でもかまいません。`examples/bot` で実行します。登録したコマンドは保存されるので、コマンドを変えたときだけ実行し直します）

   ```bash
   DISCORD_APPLICATION_ID=900000000000000001 DISCORD_BOT_TOKEN=dummy \
     DISCORD_API_BASE_URL=http://localhost:4567/api/v10 pnpm run register
   ```

4. http://localhost:4567 を開き、入力欄に `/` を入れてコマンドを実行する（↑↓ で候補を選び、Tab で補完、Enter で実行します）

## 対応している Discord API

| エンドポイント                                      | 用途                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------- |
| `PUT /applications/{id}/commands`（guild 単位も可） | コマンドの登録                                                            |
| `PATCH /webhooks/{id}/{token}/messages/@original`   | 元のメッセージの編集                                                      |
| `DELETE /webhooks/{id}/{token}/messages/@original`  | 元のメッセージの削除                                                      |
| `POST /webhooks/{id}/{token}`                       | 追加のメッセージ                                                          |
| `POST /interactions/{id}/{token}/callback`          | Gateway で受け取った interaction への応答と、添付ファイルのある最初の応答 |

メッセージの作成・編集は、添付ファイルのある `multipart/form-data`（`payload_json` と `files[n]`）も受け付けます。添付ファイルはシミュレータのメモリに保存して `/attachments/<id>/<ファイル名>` で配信し、本物の Discord と同じく、components の `attachment://<ファイル名>` をその URL に置き換えます。Thumbnail と MediaGallery は画像を表示し、File はダウンロードのリンクにします。保存した添付ファイルは、シミュレータを再起動するまで残ります。

## 環境変数

| 名前       | 既定値                      | 内容                                                     |
| ---------- | --------------------------- | -------------------------------------------------------- |
| `BOT_URL`  | `http://localhost:8787/`    | interaction の送り先（Bot の Interactions Endpoint URL） |
| `PORT`     | `4567`                      | シミュレータのポート（使用中なら起動に失敗します）       |
| `KEY_PATH` | `.disact-simulator/key.pem` | 署名用の鍵の保存先                                       |

## 未対応のもの

- コマンドのオプション（引数）、オートコンプリート、コンテキストメニューのコマンド
- modal でのファイルのアップロード（空で送信します）
- メッセージへの添付ファイルのアップロード
