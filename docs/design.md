# disact 設計メモ

実装前に決めた設計方針をまとめる。実装で方針を変えた場合はこのファイルも更新する。

## 基本モデル

- 主なターゲットは Cloudflare Workers / Durable Objects 上の HTTP Interactions。Node.js でも動く
- コンポーネントツリーはメモリに常駐させない。interaction が来るたびに、保存した props/state からツリーを描画し直す
- handler（`onClick` など）のクロージャは保存しない。描画が props/state から決定的に決まるので、再描画すれば同じ handler が得られる
- handler はツリー上の位置（path）で特定し、path を custom_id に入れる
- React には依存しない。独自の `jsxImportSource` と軽量なレンダラーを持つ

## ランタイム非依存

- Cloudflare Workers と Node.js の常駐サーバーの両方で動かす。特定ランタイムへのロックインはオプションにする
- core（`disact`）は Web 標準の API（`fetch` / `Request` / `Response` / `crypto.subtle`）だけを使い、ランタイム固有の import をしない
- ランタイム固有の処理は subpath のアダプタに分ける（例: `disact/cloudflare` に Durable Object の store、`disact/node` に `node:http` との接続）
- interaction の受け取り方と応答の返し方を分離する
  - HTTP Interactions: 応答を HTTP レスポンスとして返す
  - Gateway（Node の常駐 Bot など）: interaction オブジェクトを受け取り、応答は REST の callback エンドポイントに送る
  - 振り分け（コマンド・コンポーネント・modal の submit・fallback、コマンドの defer と Suspense の差し替え）は `createInteractionRouter`（内部）にまとめ、HTTP と Gateway の handler はその前後（受け取りと応答の送り方）だけを持つ
- `rest`（Discord API の呼び出しの設定）と `deferAfterMs` は `createDisact` だけで指定し、`createInteractionHandler` / `createGatewayHandler` は app の設定を使う
  - handler にも指定できると、片方だけに渡したときに webhook と callback の送り先や defer の時間が食い違うため。handler ごとに変えたい場面は思いつかないので、上書きもできないようにする
  - app の `_settings` に持たせて handler が読む。`_` で始まる名前と `@internal` で、利用者が触るものではないことを示す
  - WeakMap で app に紐づけると公開する interface には出ないが、disact が 2 重に読み込まれたときや `createDisact` を通らない app を渡したときに、設定が欠けたままエラーにならずに進む。型に出せば、設定の無い app は型エラーになる
- Gateway 用の `createGatewayHandler(app, options)` は core（`disact`）に置く
  - 使うのは `fetch` だけで、ランタイム固有の処理が無いため。discord.js は Bun や Deno でも動き、Gateway のクライアントは Node 以外でも動かせるので、`disact/node` に置くと不要な制約になる
  - 名前は受け取り方で `createInteractionHandler`（HTTP）と区別する。`handle(interaction)` と `drain()` を持つオブジェクトを返す
  - 渡すのは discord-api-types の形の生の JSON（`APIInteraction`）。discord.js の `Interaction` クラスや `toJSON()` は API の JSON と形が違うので、`raw` イベントの `INTERACTION_CREATE` パケットの `d` を使う（例は README）。discord.js は依存に加えない（例のためだけに重い依存を持たないため）
  - 最初の応答を callback に送ってから、2 回目以降を webhook で送る。callback が Discord に届く前に webhook で編集や追加のメッセージを送ると、元のメッセージが無い（404）か、後から届いた最初の応答で上書きされる。そのため `DispatchOptions.acknowledged`（callback を送り終えたら解決する Promise）を渡し、webhook の fetch をそれまで待たせる
    - 待たせるのは REST の fetch を包んで行う。responder や webhook の作り方は変えない
    - callback の送信が失敗しても待たせ続けず、続きの webhook の操作を失敗させて onError に渡す
  - `waitUntil` は handler の中の `createBackgroundTasks` で追跡し、`drain()` で待てるようにする。最初の応答を送る前の interaction も追跡するので、終了時に処理中のものを取りこぼさない
  - 例外（処理、callback の送信、応答の後の処理）は `onError`（省略時は `console.error`）に渡し、`handle` は reject しない。イベントの listener から呼ぶため、reject すると未処理の rejection になる。結果は `"responded" | "unhandled" | "failed"` で返す
  - PING は HTTP Interactions のエンドポイントの確認にだけ来るので、HTTP の handler だけが扱う
- Workers では公開鍵などを env から受け取るので、handler をリクエストごとに作らずに済むようにする
  - `createInteractionHandler` の `publicKey` には `(env) => string` も渡せ、`handler(request, { env })` の env を渡す。core は env の形を知らないので、型引数で受け取る
  - 読み込んだ公開鍵（`CryptoKey`）は 16 進数の文字列ごとにモジュールで共有する。handler を作り直しても `importKey` は 1 回で済む
  - `disact/cloudflare` の `createWorkerHandler(app, options)` は、`{ fetch(request, env, ctx) }` を返し、env と `ctx.waitUntil` を handler に渡す。そのまま default export できる
  - Durable Object の store のように app の作成に env の binding が要る場合のために、app の代わりに `(env) => Disact` も受け取る。作った app と handler は env のオブジェクトごとに WeakMap で覚える（env はふつう isolate の中で同じオブジェクトだが、違っても作り直すだけで動きは変わらない）
  - `import { env } from "cloudflare:workers"` でモジュールの最上位から env を読む方法もあるが、テストで env を差し替えにくいので例には使わない
- 常駐サーバーではメモリ上の store だけで完結できるようにする（外部ストレージを必須にしない）
- `waitUntil` は注入する。常駐サーバーでは Promise を追跡し、終了時に待てるようにする

## 1 interaction の流れ

```
custom_id → instanceId / path / event を取り出す
→ props/state を復元
→ 描画して path の handler を見つける（lookup）
→ handler を実行（setState はキューに積む）
→ 更新を適用して再描画
→ type 7 UPDATE_MESSAGE で応答
→ state を保存
```

## JSX とコンポーネント

- Discord の部品（`Button` / `ActionRow` / `Container` など）は関数コンポーネントではなく **host 要素**にする
  - 小文字タグではなく、型付きの定数として export する（`export const Button: HostComponent<ButtonProps>`）
  - シリアライズ、上限の検証、置き場所の検証、handler ID の割り当てはレンダラーがまとめて行う
  - Discord の新しい部品のための逃げ道として `<Raw>` と `createHost()` を用意する
- **ラベルは children で書く**（`<Button>+1</Button>`）。children に置けるのは文字列と数値だけで、連結して label にする
- **文字列の子はデフォルトで Markdown エスケープする**。Markdown として解釈させるときは `mdText` タグ付きテンプレートで明示する
  - 実行時には JSX のリテラル文字列と `{}` で埋め込んだ値を区別できないため、リテラルもエスケープ対象になる（React で文字列中の `<b>` がタグにならないのと同じ）
  - `mdText` はリテラル部分をそのまま、埋め込んだ値をエスケープして連結する。信頼できる文字列をそのまま使うときは `rawMarkdown()` を使う
  - タグ名を `md` にしないのは、Prettier / oxfmt が `md` `markdown` タグのテンプレートを Markdown として整形し、実行時の文字列が変わってしまうため
- TextDisplay の中では、書式を要素でも書ける（`mdText` と混ぜて使える）
  - HTML に対応するものは小文字のタグ（`b` `i` `u` `s` `code` `pre` `a` `h1`〜`h3` `blockquote` `ul` `ol` `li` `br`）。JSX ランタイムがタグ名を書式の host コンポーネントに置き換え、型は `JSX.IntrinsicElements` で付ける。一覧に無いタグは型エラーで、実行時もエラーにする
  - Discord 固有のものはコンポーネント（`Spoiler` `Subtext` `Mention` `Timestamp` `CustomEmoji`）
  - 書式の要素は host の定義に Markdown への書き出し方を持ち、TextDisplay が子を順に連結する。中の文字列はこれまでどおりエスケープする
  - 行単位の書式（見出し・subtext・引用・リスト・コードブロック）は、行の途中に置かれたら改行してから書く。リストの項目が複数行になるときは、2 行目以降を記号の幅だけ字下げする（入れ子のリスト）
  - TextDisplay の子の型は要素を許すので、書式でない要素（Button など）を置いたら描画時にエラーにする
- ボタンや選択肢のラベルは Markdown として表示されないので、エスケープしない
- OverflowMenu の項目（`MenuItem`）は Button と同じく `onClick` で受け取り、custom_id の割り当ても Button と同じにする。項目は `MenuGroup` で分けるが、分けないときは `MenuItem` を直接置けるようにし、1 つのグループにまとめて出力する（`MenuGroup` と `MenuItem` を並べたらエラー）
- Collapsible の開閉はクライアントの中だけで起き、interaction が届かないので state にしない。`expanded` は最初に表示するときの状態だけを決める
- Thumbnail の `size` は Discord の数値ではなく名前（`"largeResponsive"` / `"large"` / `"mediumResponsive"` / `"medium"` / `"small"`）で指定する。Separator の `spacing` と同じ扱い
- コンポーネント数の上限（40 個）は、Collapsible の項目と OverflowMenu のグループを数えず、その中の部品を数える（Discord の数え方に合わせる）
- `allowed_mentions` はデフォルトで何も許可しない
- メッセージ全体の設定（ephemeral / allowedMentions / files）は、ルートの `<Message>` で指定する。Components V2 のフラグはライブラリが常に付ける
- リストを描画するときは `key` を必須にする（開発時に警告）。path には index ではなく key を使い、データが変わったときに別の要素の handler を誤って実行しないようにする
  - key は文字列にして比べる。数の `1` と文字列の `"1"` は同じ key として重複のエラーにする（位置では文字列になり、同じ state と custom_id を共有してしまうため）
  - 位置は `/` で区切るので、key の `%` と `/` はエスケープして入れる。そのままだと key `"a/k:b"` と、key `"a"` の中の key `"b"` の子が同じ位置になる

## レンダラーと hooks

- async コンポーネントは**どの階層でも**使える。兄弟のコンポーネントは `Promise.all` で並列に描画する
- **hook は最初の `await` より前に呼ぶ**。コンポーネントの同期的な部分が終わった時点で hook の文脈を閉じ、`await` の後に hook を呼んだら実行時エラーにする
- スケジューラは持たない。handler の Promise が settle するまでを1つのトランザクションとし、その間の setState は batch する
- render 中の setState は dirty フラグを立て、ツリー全体を収束するまで描画し直す（回数に上限を設け、超えたらエラー）
- Context（`createContext` / `useContext`）を v1 に含める
- `<ErrorBoundary fallback onError>` で、子の描画中の例外（async コンポーネントの失敗を含む）を捕まえて fallback を描画する
  - handler の中の例外や、描画結果の検証のエラーは対象外（React と同じ）
  - 子は `$content`、fallback は `$fallback` という別の位置として描画し、失敗した子の state は保存しない
  - 兄弟の並列描画は、すべての完了を待ってから最初の例外を投げる（失敗後も兄弟の描画が続いて state が残るのを防ぐため）
- `<Suspense fallback timeout>` で、中身の描画が応答の締め切りに間に合わなければ fallback で応答し、中身ができたら webhook でメッセージを編集して差し替える
  - 締め切りは、自動で defer するまでの時間から余裕（500 ミリ秒）を引いたもの。`timeout` を指定すると、それより早く fallback に切り替える
  - 描画結果に Suspense のノードを残し、中身ができたらそのノードだけを差し替える（描画し直さないので、データ取得が二重にならない）。シリアライズのときに、中身があれば中身、無ければ fallback に展開する
  - 中身が 1 つできたら 200 ミリ秒だけ他を待ち、まとめて編集する
  - 応答や編集のシリアライズの時点で中身ができていれば、その中身を入れて送り、同じ内容の編集は送らない（描画後の保存の間に中身ができる場合など）
  - 中身を待つ間に、別の操作（fallback のボタンなど）で表示が変わっていたら、古い表示で上書きしないよう編集をやめる
    - store の view: 保存の revision が競合したらやめる
    - inline の view: サーバーに最新の表示の記録が無いので、編集の前に `GET @original` で今のメッセージを取得し、custom_id（state を含む）を比べて、この操作の流れで表示したもののどれとも違えばやめる。components の JSON は Discord が `id` などを補うので、custom_id だけを比べる
      - 比べる相手は、送ったメッセージと、それ以前に表示されていたもの（ボタンの操作なら操作される前のメッセージ、コマンドの返信なら defer した直後の部品の無いもの）。自分の応答や編集が Discord にまだ反映されていない間は、それ以前の表示が返ってくるため
      - 別の操作で変わった表示は、state が違うので custom_id がどれとも一致しない（ただし、別の操作の結果が以前と同じ state なら区別できない）
    - inline の view でも、操作できる部品（custom_id）が無いメッセージは別の操作で変わりえないので、取得しない（API の呼び出しを減らすため）
    - 制約: inline の view では、取得と編集の間（数十ミリ秒）に割り込んだ操作は検出できない。確実に防ぎたい場合は `storage: "store"` を使う
    - コマンドの返信（renderMessage）では `fetchCurrent` を渡したときだけ確かめる。`createInteractionHandler` は `GET @original` を渡す
  - `createInteractionHandler` は、defer した後の返信（fallback）の編集と中身での編集を、送った順に 1 つずつ送る（並行すると後の編集が先に反映され、fallback で上書きされうるため）
  - 差し替えの編集や取得が失敗したら onError に渡すだけにし、本人にエラーのメッセージは送らない（操作の結果は最初の応答で反映済みのため）。表示は fallback のまま残る
  - handler を探す描画（lookup）では fallback も描画し、中身は同じ締め切りまで待つ。押されたボタンが見つからず、読み込み中の中身があれば、その完了を待ってから探し直す
    - 中身の中にある Suspense は、外側の中身ができてから登録されるので、見つかるか読み込み中のものが無くなるまで繰り返す
  - 入れ子の Suspense では、外側の中身ができたら、その中の内側の Suspense の中身を同じように待って差し替える
    - 差し替えで待つのは、表示に出ている Suspense だけにする（中身ができた Suspense の fallback の中にあるものは、終わるのを待たず、終わっても編集しない）
    - 中身の中の Suspense の中身がすぐ失敗した場合は、Suspense では捕まえず外側の中身の失敗として伝わる（捕まえるのは ErrorBoundary）
  - 応答の時点で描画が終わっていない中身の state は、保存済みの値を引き継ぐ
  - 中身ができて fallback が表示から消えたら、fallback の中の state は捨てる（差し替えで保存せず、次に fallback を出すときは初期値から始める）
  - 間に合わなかった中身は render が返った後も描画を続けるので、描画の状態（締め切り、使われた位置、間に合わなかった Suspense）は描画ごとに分ける。後の描画が始まった古い描画の続きは、使い捨ての Fiber で描画して state を残さない
  - 描画の終わりのアンマウントでは、描画が終わっていない Suspense の中身にある state は残す（この後描画されうるため。ボタンを探す描画で遅れた中身が作った state もここに含まれる）
  - fallback で応答した後に中身の描画が失敗したら、fallback のまま onError に渡す（エラー表示を出したいときは中身を ErrorBoundary で包む）
  - コマンドの返信（renderMessage）でも、deadline と onUpdate を渡すと同じように差し替える
- 開発時のチェックは `createDisact({ dev: true })` で切り替える（Workers には `NODE_ENV` が無いため）

## インタラクション

- view ごとに `access: "invoker" | "anyone" | (event) => boolean | string` を指定できる。**既定は `"invoker"`**。権限のない人が操作したら ephemeral で拒否を返す
  - 拒否の文言は access の種類で分ける。`"invoker"` は `messages.forbidden`（コマンドを実行した人だけ）、関数が false を返したら `messages.denied`（権限が無い）。関数が文字列を返したらそれを使う（ロールや期限など、拒否の理由は関数の中でしか分からないため）
- select は**制御コンポーネント**にする（`value` と `onSelect`）。`value` を省略した場合は、ライブラリが内部の state で直前の選択を保持する
  - 公開する `StringSelect` などは host 要素を包む関数コンポーネントにし、その `useState` に選択を保存する。host 要素は state を持てず、描画し直すと選択が消えるため
  - `value` を渡したときも hook は呼ぶが、初期値のままなので保存されず custom_id は長くならない。包む分だけ path が 1 段深くなる（エラーの位置は `StringSelect[0] > StringSelect[0]` のように出る）
  - 保存する値は文字列の配列にする（UserSelect などは ID、MentionableSelect は `user:<id>` / `role:<id>`）。解決済みのオブジェクトを保存すると custom_id に収まらないため
- handler の引数 `e` に、操作したユーザー・メンバー・guild・locale などを入れる。描画中は `useInteraction()` で同じ情報を取得できる。UserSelect などの値は解決済みのオブジェクトで渡す
- instance ID は初回の描画時に短いランダム ID を生成する（初回応答の時点ではメッセージ ID が無いため）。custom_id、store のキー、DO の `idFromName` に使う
- handler で例外が出た場合は ephemeral で汎用のエラーを返し、`onError` に渡す。state は保存しない
- view のバージョン不一致や state の欠落は、ephemeral で「期限切れ」と返し、可能ならコンポーネントを disabled にして描画し直す

## state の保存

- props/state は `JsonValue` に限定する
- 初期値と同じ state は保存しない（custom_id に収まる量を増やすため）。復元時に見つからない state は初期値を計算し直す
  - そのため、`useState` の初期値は props だけから決まる値にする必要がある。時刻や乱数、`useInteraction()` の情報（操作したユーザーなど）に依存させてはいけない
  - 開発時は初期化関数を 2 回呼び、結果が違えば警告する（interaction への依存は検出できない）
- props と state の保存先は view ごとに `defineView({ storage })` で明示する
  - `"inline"`（既定）: custom_id に埋め込む。収まらなければエラーにする（暗黙的に store へ移すと、外部ストレージへの依存が定義から読み取れず、データ量しだいで動作が変わるため）
  - `"store"`: `StateStore` に保存し、custom_id には参照だけを入れる。`createDisact` に store が無ければ登録時にエラーにする
- custom_id の形式は `d3<i|r>:<view>:<version><handler><data>`
  - 形式のバージョンと種類（i: 埋め込み、r: store の参照）を先頭にまとめる。handler は base32768 の 2 文字（漢字かハングル）で version に使える英数字と区別できるので、前後に区切りを入れない
  - Discord は custom_id の 100 文字の上限をコードポイントで数え、日本語や絵文字もそのまま往復する（実機で確認済み）。そのため 1 文字に多くの情報を詰める
  - 埋め込む snapshot は `[props, 位置, 番号, 値, 番号, 値, 位置, …]` の平らな配列にする。state のキー（"0/1" のような位置と "0" のようなフックの番号）を文字列のまま入れると長いため。位置は "/" で区切った配列にし、整数の形の段だけ整数にする（key を含む段は文字列のまま残すので、元のキーに正確に戻せる）
  - 埋め込む snapshot は CBOR（cborg）にして、base32768（CJK 統合漢字・拡張 A・ハングル音節の範囲を使い、1 文字に 15 ビット）で文字列にする。base64 の JSON と比べて約 3 分の 1 の長さになる
  - 使う文字は Unicode の正規化（NFC）で変わらない範囲に限る
  - handler の識別子は、位置とイベント名の FNV-1a ハッシュを base32768 の 2 文字（30 ビット）にしたもの
  - view の名前とバージョンは、デバッグしやすいよう英数字のまま残す
- `StateStore` は差し替え可能にする（memory / Durable Object / KV など）。version による compare-and-set を持つ
- Durable Object 版（`disact/cloudflare`）は instance ID ごとに 1 つの DO を使う。revision の比較と保存を DO の中で行うので、同時に来た保存のうち片方だけが成功する
  - 競合した操作には「もう一度お試しください」と返す。操作全体を DO の中で直列に処理する方式は、必要になったら検討する
  - DO との受け渡しは JSON 文字列にする（再帰型の JsonValue を RPC の型に通すと型推論が深くなりすぎるため）
  - `ttlMs` を指定すると、最後の保存から一定時間後に alarm で削除する

## コマンド

- コマンドのオプションは `CommandContext.options` の型ごとの関数（`options.integer("count")` など）で読む。指定されなければ undefined、型が違えば例外にする
  - 平らなオブジェクトにすると値の型が unknown になり、利用者が毎回絞り込む必要があるため。コマンドの定義（登録）を disact は扱わないので、名前から型を推論することもしない
  - user / role / channel / mentionable はセレクトメニューと同じ解決済みの形（`SelectedUser` など）で返す
  - サブコマンドとグループは辿って平らにし、`subcommand()` / `subcommandGroup()` で名前を読む。中のオプションは同じ関数で読める

## 応答と時間制限

- handler や描画が遅い場合は自動で defer（type 5 / 6）し、続きを `waitUntil` で処理して webhook の PATCH で更新する
- `flush()` で途中経過を明示的に表示できる。1回目は通常の応答、2回目以降は webhook の PATCH になる
- `waitUntil`、`now()` は注入できるようにし、テストで制御できるようにする

## 添付ファイル

- `<Message files>` に `{ name, data, description?, reuse? }` の配列で指定する。`data` は Web 標準の型（`Blob` / `ArrayBuffer` / `Uint8Array` / 文字列）に限る。Workers と Node.js の両方で扱え、core がランタイム固有の型（`Buffer` など）に依存しないため
  - `data` には、それらを返す関数（async も可）も渡せる。アップロードするときにだけ呼ぶので、reuse で使い回すときは画像の生成などの重い処理を省ける。429 で再試行しても 1 回だけ呼ぶ
- File / Thumbnail / MediaGalleryItem からは `attachment://<name>` で参照する
  - 開発時（`dev: true`）は、参照先が files に無ければエラーにする。本番では確かめない（参照を間違えても、Discord がエラーにするか表示されないだけで済むため）
  - 参照は components の `url` の値だけから集める（Raw で書いた部品も含む）。TextDisplay の本文に書いた `attachment://` は参照ではない
  - 同じ名前のファイルは参照で区別できないので、重複したら常にエラーにする
- 添付があるときだけ `multipart/form-data`（`payload_json` と `files[n]`、`attachments` の `id` は `n`）で送り、無ければこれまでどおり JSON で送る。対象は interaction の callback・webhook の `@original` の PATCH・followup の POST
  - `FormData` の content-type は境界の文字列を含むので、fetch に付けさせる
  - 429 で再試行するときは `FormData` を作り直す（送った body を使い回せるとは限らないため）
- HTTP Interactions の最初の応答に添付があるときは、callback エンドポイント（`POST /interactions/{id}/{token}/callback`）に multipart で送り、元の HTTP リクエストには本文の無い 202 を返す
  - Discord のドキュメントでは、HTTP レスポンスとして返す応答は JSON だけが示され、ファイルの添付は callback エンドポイントで行うとされている。callback で応答したときは HTTP に 202 を返すことも定められている
  - 先に defer して webhook の編集で添付する方法は採らない。「考え中…」の表示が挟まり、API の呼び出しも増えるため
  - 制約: アップロードも 3 秒の応答期限に含まれる。自動の defer は描画の遅さにしか効かないので、大きなファイルを添付するときは、先に `flush()` などで応答を済ませてから webhook で送るとよい
- 更新（type 7 と `@original` の PATCH）で files を送ると、以前の添付を置き換える（Discord は `attachments` に無い添付を消す）。files を指定しない描画では `attachments` を送らないので、以前の添付は残る
  - Components V2 のメッセージでは、components から参照していない添付を Discord は保存しない。表示されず、返すメッセージの `attachments` にも部品にも出てこない（本物の Discord の type 4 の callback と `@original` の PATCH で確かめた）。そのため、参照していないファイルに `reuse` を付けても、使い回す添付が見つからず毎回アップロードされる
  - 描画のたびに files を作るので、既定ではボタンの操作や Suspense の差し替えのたびにアップロードし直す
- `reuse: true` のファイルは、元のメッセージに同じ名前の添付があれば、アップロードせずに既存の id を `attachments` に入れて残す。無ければ普通にアップロードする（エラーにはしない）
  - 中身が変わったかはライブラリでは判断できない（Discord の添付にはハッシュが無く、ハッシュを state に保存すると custom_id を圧迫する）。そのため名前だけで決め、利用者が明示するオプトインにする。中身が変わりうるファイルには付けない
  - 既存の添付は、元のメッセージを送るたびに覚え直す（`AttachmentTracker`）
    - 添付は、メッセージの `attachments` と、部品のメディアの `attachment_id`（ファイル名は添付の URL の最後の部分）の両方から読む。Components V2 のメッセージでは、部品から参照している添付は `attachments` に入らず、`attachment_id` にだけ入る（本物の Discord で確かめた）
    - 部品の操作: interaction の `message` から始める
    - webhook の `@original` の PATCH: Discord が返す編集後のメッセージの添付を覚える。返るメッセージにも、部品のメディアの `attachment_id` が入る（本物の Discord で確かめた）
    - 最初の応答（type 7 や、HTTP で返した type 4）: Discord から添付の id が返らないので、使い回したものだけを覚え、新しくアップロードしたものは次の編集で送り直す（`GET @original` で取る方法は、呼び出しが増えるので採らない）
  - 分からないときは常にアップロードする。失敗しても無駄なアップロードが 1 回増えるだけで、表示は壊れない
  - 使い回した添付も、components の `attachment://<ファイル名>` で参照し続けられる。添付の id は変わらない（本物の Discord の type 7 と `@original` の PATCH で確かめた。PATCH で覚え直した id を、同じ interaction の次の PATCH でも、次の操作の type 7 と PATCH でも使い回せた）

## modal

- Discord の modal は Submit / Cancel をクライアントが自動で付ける。Cancel は Bot に通知されず、modal 内に Button は置けず、submit への応答として modal は開けない
- `defineModal<Props, Values>(name, (props, fields) => <Modal title>…</Modal>, { schema })` で中身を JSX で書く
  - 描画関数の第 2 引数は `Values` のキーごとの入力欄の参照（`FieldRefs<Values>`、各キーは `FieldRef<Values[K]>`）。入力欄（`TextInputField` / `StringSelectField` / `UserSelectField` / `RoleSelectField` / `MentionableSelectField` / `ChannelSelectField` / `FileUploadField` / `RadioGroupField` / `CheckboxGroupField` / `CheckboxField` / `ColorPickerField`）は普通に import し、`field={fields.comment}` で参照を渡す
    - 入力欄を部品にするとき、部品は参照の型（`FieldRef<string | undefined>` や `FieldRefs<{ start: string }>`）だけを受け取ればよく、modal の値の型のジェネリクスを持たなくて済む。以前は入力欄のコンポーネント自体を `Values` に結びつけて第 2 引数で渡していたため、部品が `ModalFields<V>` のジェネリクスを持つ必要があった
    - 入力欄は `<T extends 値の型の上限>` のジェネリクスで、参照から T を推論する。値の型に合わない参照は型エラーになり、T が undefined を含むなら `required={false}` を求め、含まないなら `false` を禁じる。参照は実行時に値の型を知らないので、`required` を参照から自動では決められない
    - `FieldRef<T>` は T について反変（`in T`）。T は「この欄に置いた入力欄が返してよい値の型」なので、`FieldRef<string>` を受け取る部品（必須の入力欄）に `string | undefined` の欄を渡しても安全。共変にすると、任意の入力欄を `string` の欄に置けてしまう
    - 参照は、読まれたキーを name にした `{ name }` を返す Proxy で作る。`Values` のキーは実行時に分からないため。thenable と誤認されないよう、`then` と `toJSON` は返さない
    - 入れ子の参照（`fields.period.start`）は作らない。Discord の modal は入力欄が 5 個までで値も平らなので、まとめた部品は `FieldRefs<Sub>` を受け取る形で足りる
    - メッセージの `StringSelect` などとは別のコンポーネントにする。メッセージ側は `value` と `onSelect` で選択を state に持つが、modal 側は開いたときの `defaultValue` と submit 時の値しかなく、props の意味が違う。置き場所（`<Modal>` か `<ActionRow>` か）も型では分からないので、1 つの部品の props の union にすると誤りを型で検出できない
  - 入力欄は `label` / `description` を自分で持ち、Discord の Label で包んで出力する（`<Label>` で包む書き方より短く、型も付けやすいため）
  - 入力欄の置き忘れだけは型で検出できないため、開発時は submit された値を Proxy で包み、置いていない入力欄の値を読んだらエラーにする。Standard Schema を渡した場合は submit 時に検証し、失敗したら reject する
  - 入力欄の custom_id は参照のキーそのもの。submit 時に modal を描画し直す必要はない
- 親の view では `useModal(Modal, { onSubmit: (values, props, { reject }) => … })` で受け取り、handler の中で `open(props)` する
  - open に渡した props は useModal の内部の state として保存する。modal の custom_id には view の state と同じ payload（埋め込みか store の参照）を入れ、submit 時に view を復元する
  - submit 時に useModal を見つけるため、hook の位置から ID を作る `useId` を使う
  - interaction の情報と modal の登録先は 1 つの内部 Context でまとめて渡す（Provider の段数を増やすと state の保存キーが長くなるため）
- `open()` は最初の応答より前に呼ぶ必要がある（`flush()` や自動 defer の後はエラー）
- open と同時に変えた state は保存するが、modal で応答するのでメッセージの表示は submit まで変わらない
- `reject(msg)` は理由を ephemeral で返し、state は変えない
- スラッシュコマンドからは `defineCommand({ modal, handle, onSubmit })` で modal を開く。`handle` の `openModal(props)` が type 9 の応答を返す
  - コマンドには復元できる state が無いので、submit を受ける処理はコマンドの定義に持たせ、modal の custom_id にはコマンド名と props を入れる（`d3c:<command>:<props>`。props は CBOR を base32768 にしたもの）。コマンド名には漢字なども使えるため、props とは ":" で区切る（コマンド名に ":" は使えない）
  - 1 コマンドにつき modal は 1 つにする。values と props に型を付けやすく、useModal と同じ書き方になるため。複数の modal を開き分ける需要が出たら考える
  - submit は `commands` から名前で定義を探す。modal を持たない定義に変わっていたら期限切れを返す
  - onSubmit の返信もコマンドと同じく、遅ければ defer して webhook で編集する。defer の後に reject したら、理由のテキストで元のメッセージを編集する（本人だけに見せるかは定義の `ephemeral` で defer の時点に決まる）
  - router はコマンドの modal の custom_id を、view の modal より先に調べる（`d3c:` も disact の custom_id の形なので、view の側では期限切れと判定されるため）

## テスト用ライブラリ（`disact/testing`）

- `renderView(View, props, options)` で view を描画し、react-testing-library のように表示内容で部品を探して操作・検証できる
  - 探すメソッドは Testing Library と同じく `get` / `query` / `find` と、すべてを返す `getAll` / `queryAll` / `findAll` を揃える。範囲を絞る `within` は入れない（何番目かは `getAll...()[n]` で選ぶ）
  - 1 つを返すもの（`get` / `query` / `find`）は、複数に一致したら例外にする。文字列の照合の既定は全体の一致で、`{ exact: false }` で部分一致にする（Testing Library と同じ）
  - `user.click` にラベルを渡したときはボタンだけを探す。OverflowMenu の項目は `getMenuItem` で取り出して渡す。Discord では開いて選ぶ操作で、ボタンからメニューへ移したことにテストで気づけるようにするため。メニューを開く手順は求めない（開閉は interaction を送らず、Bot の状態について確かめられることが増えないため）
  - 最初の描画は、本物の reply と同じくスラッシュコマンドの interaction（実行したのは `invoker`）を渡して行う。`useInteraction()` で実行したユーザーが取れる。`invoker: null` ならコマンドへの応答でないメッセージとして描画する
  - `screen`: `getByText` / `queryByText` / `findByText`、`getButton` / `findButton`、`getSelect`、`texts()`、`ephemerals()`、`modal`、`debug()`
  - `user`: `click` / `select` / `submitModal` / `closeModal`。応答が返った時点で戻り、その後の更新は `findBy...` か `settle()` で待つ
  - 見つからなければ、`debug()` の出力（メッセージの構造）を含めた例外にする
- Discord REST のモック（`createMockRest`）を内蔵し、webhook での編集（Suspense・flush・defer の後の更新）や本人にだけ見えるメッセージも、実際と同じ流れで画面に反映する。シミュレータでも使い回す
- `renderCommand(name, { views, commands, options })` でスラッシュコマンドから始めるテストを書ける。`createInteractionRouter` で handler と同じ振り分けを通すので、defer や `defineCommand` の modal も本物と同じ流れで画面に反映する
  - `renderView` と画面の状態・操作（`screen` / `user`）を共有する。部品の操作や modal の submit も router を通す
  - type 4 の応答は、部品を含めば新しいメッセージとして表示し（コマンドや submit への返信）、テキストだけなら本人にだけ見えるメッセージとして記録する
- 低レベルの `createTestSession` と、interaction を組み立てる関数も引き続き提供する
- `createMockRest` は添付ファイルのある multipart も受け、`payload_json` の `attachments` と `files[n]` を組にして `files` に戻して渡す。reuse で残す添付のために、テスト用のメッセージとモックで同じ添付の id をファイルごとに振る。Bot に渡すメッセージは本物の Discord と同じ形にする（Components V2 では、部品から参照している添付を `attachments` に入れず、部品の `attachment_id` に入れる）。`renderView` では `screen.files()` と `debug()` で添付を確かめられる。interaction の callback も受けられる（Gateway や添付のある最初の応答のテスト用）。token ごとの処理（`editOriginal` / `followup` / `getOriginal` / `callback`）はどれも省略でき、省略したものは受け付けるだけにする。元のメッセージ（callback のメッセージに `@original` の編集を重ねたもの）はモックが token ごとに覚え、`getOriginal` を省略したときに返す（callback だけを確かめるテストで空の関数を書かずに済むように）

## シミュレータ（`simulator/`）

- Discord API のモックと、React + Tailwind CSS の UI からなる（詳しくは simulator/README.md）
- サーバーは Vite のプラグインとして実装し、開発サーバー（`vp dev`）とプレビューサーバー（`vp preview`）のミドルウェアで動かす。別のサーバーや tsx を用意せずに済み、サーバー側のコードを変えると Vite が再起動する
- Bot とは HTTP で接続する。シミュレータが署名した interaction を Bot の Interactions Endpoint に送り、Bot は本番と同じコードのまま、公開鍵と `rest.baseUrl` だけを差し替える。Workers や Durable Object を含めて本番と同じ経路で動く
- Bot が使う Discord API（コマンドの登録、webhook での編集・削除・追加のメッセージ、callback）を本物と同じパスで受ける
- 添付ファイルのある multipart も受ける。中身は UI に送る状態に入れず（大きくなるため）、メモリに保存して `/attachments/<id>/<ファイル名>` で配信する。本物の Discord と同じく、components の `attachment://` をその URL と `attachment_id` に置き換え、Components V2 のメッセージでは部品から参照している添付を `attachments` に入れない。ファイルの種類が送られなければ、拡張子から推定する
- UI とのやり取りは oRPC にする。状態（メッセージ・modal・登録済みのコマンド・やり取りのログ）は event iterator で送り、操作は zod で検証してから処理する。操作するユーザーを切り替えられる
- Markdown は marked で構文木にして React で描画する。Discord 独自の書式（`__` の下線・スポイラー・subtext・`>>>`・メンション・タイムスタンプ）は拡張で足し、Discord に無い書式（表・水平線・画像・HTML など）は無効にする
- ログの JSON は shiki で色付けする（JSON の文法とテーマだけを読み込む）
- ログは interaction（token）ごとにまとめ、関わったメッセージ（操作したもの・応答で作られたもの・編集されたもの）を記録して、メッセージから絞り込めるようにする
- 本物の Discord に近づけるため、interaction の配送と Discord API の応答に遅延を入れられる。範囲からランダムに選び、実行中に変えられる。遅延が 0 のときは await せず、呼んだ時点で状態に反映する（テストを同期的に書けるようにするため）
- 登録されたコマンドと遅延の設定は鍵と同じ場所に保存する。Vite はサーバー側のコードを変えると再起動するため、そのたびに登録し直さずに済むようにする
- 選んでいるユーザー・チャンネルやパネルの大きさなど、画面の好みは localStorage に保存する
- custom_id は `disact/testing` の `decodeCustomId` で解読し、view・バージョン・埋め込まれた props と state を表示する。ログの custom_id を押すか、メッセージの部品を右クリックするか、貼り付けて開く

## 後回しにしたもの

- リクエスト単位の `cache()`
- lookup 時に対象の handler への経路だけを描画する最適化
- 計装（ログ・トレース）の仕組み
- スラッシュコマンドの定義と登録、i18n（オプションの読み取りだけは `CommandContext.options` で扱う）
- modal の reject の後に出す「再入力」ボタン

## コーディング規約

- 関数は `const` とアロー関数で書く（oxlint の `func-style` で強制）
- class は避け、ファクトリ関数とクロージャで書く。`Error` の継承のように class が明らかに適している場合だけ使う
- 戻り値が `never` の関数を制御フロー解析に効かせたい場合は、変数に関数型の注釈を明示する
