# テスト

`disact/testing` の `renderView`（コマンドから始めるときは `renderCommand`）を使うと、Discord にも Bot のサーバーにもつながずに view の振る舞いを確かめられます。書き方は React Testing Library に似せており、表示されている文字やボタンのラベルで部品を探して操作できます。

テストランナーは問いません。以降の例は Vitest で書いています。

## `renderView`

`renderView(view, props, options)` は、view をスラッシュコマンドへの返信として描画し、`screen`・`user`・`settle` を返します。次の例では、描画したカウンターのボタンを押し、表示されたテキストを検証しています。

```tsx
describe("Counter", () => {
  test("+1 と -1 で値が変わる", async () => {
    const { screen, user } = await renderView(Counter, { label: "カウンター" });

    await user.click("+1");
    await user.click("+1");
    await user.click("-1");

    expect(screen.getByText(/^現在の値/)).toBe("現在の値: 1");
  });
```

`renderView` は内部で `createDisact` を呼ぶため、事前に view を登録する必要はありません。`store` を省略するとメモリ上のストアを使うため、`storage: "store"` の view もそのまま描画できます。

`options` には `createDisact` のオプション（`dev`・`deferAfterMs`・`messages` など）のほか、次の表に示すテスト用のオプションも渡せます。

| オプション | 内容                                                                                   |
| ---------- | -------------------------------------------------------------------------------------- |
| `user`     | 操作するユーザー。省略時は `TEST_USER`                                                 |
| `invoker`  | コマンドを実行したユーザー。省略時は `user`。`null` ならコマンドの返信でないメッセージ |
| `guildId`  | 指定するとサーバー内の操作になり、`member` が入る                                      |
| `views`    | 一緒に登録する view                                                                    |

## `screen` で表示内容や部品を調べる

`renderView` が返す `screen` を使うと、表示されているメッセージの本文や部品、エラーメッセージ、添付ファイルなどを取得できます。

| メソッド・プロパティ                             | 内容                                                             |
| ------------------------------------------------ | ---------------------------------------------------------------- |
| `texts()`                                        | `TextDisplay` の本文（Markdown）を表示順に返す                   |
| `getByText` / `queryByText` / `findByText`       | 照合（文字列か正規表現）に一致する本文を返す                     |
| `getButton` / `queryButton` / `findButton`       | ラベルが一致するボタン（ラベル・スタイル・無効かなど）を返す     |
| `getMenuItem` / `queryMenuItem` / `findMenuItem` | ラベルが一致する OverflowMenu の項目を返す                       |
| `getSelect` / `querySelect` / `findSelect`       | placeholder が一致する（省略時は最初の）セレクトメニューを返す   |
| `ephemerals()`                                   | 本人にだけ見えるメッセージ（エラーなど）の本文を、届いた順に返す |
| `modal`                                          | 開いている modal                                                 |
| `files()`                                        | メッセージの添付ファイル                                         |
| `message`                                        | 表示中のメッセージの JSON                                        |
| `debug()`                                        | メッセージと modal の構造をテキストで返す                        |

テキストや部品を探すメソッドは、接頭辞によって見つからないときの挙動が異なります。`get...` は例外を投げ、そのメッセージに `debug()` の出力を含めます。`query...` は `undefined` を返し、`find...` は見つかるまで待ちます（既定で 1000 ミリ秒）。

照合に文字列を渡すと、本文やラベルの全体と比べます（前後の空白を除き、連続する空白は 1 つにして比べます）。部分一致にしたいときは `{ exact: false }` を渡すと、大文字と小文字も区別しなくなります。正規表現を渡すと、その正規表現で test します。たとえば本文が「回数: 1」なら、`getByText("回数: 1")`・`getByText("回数", { exact: false })`・`getByText(/^回数/)` はどれも一致し、`getByText("回数")` は一致しません。

1 つを返すメソッド（`get...` / `query...` / `find...`）は、複数に一致すると例外を投げます。同じラベルのボタンが並んでいるのに気づかず、先頭のものを押してしまうのを防ぐためです。

どのメソッドにも、一致するものをすべて表示順に返す `getAll...` / `queryAll...` / `findAll...`（`getAllByText`・`getAllButtons`・`getAllMenuItems`・`getAllSelects` など）があります。見つからないとき、`getAll...` は例外を投げ、`queryAll...` は空の配列を返し、`findAll...` は 1 つ以上見つかるまで待ちます。同じラベルのボタンが複数あるときは、`screen.getAllButtons("削除")[1]` のように何番目かで選んで `user.click` に渡します。

メッセージに添付されたファイルの中身は、`screen.files()` で確かめられます。あわせて `renderView` のオプションで `dev: true` を指定すると、`attachment://` の参照先が `files` にあるかも検証します。

```tsx
const { screen } = await renderView(SalesReport, { values: [10, 20] }, { dev: true });
```

## `user` で操作を再現する

`renderView` が返す `user` を使うと、ボタンのクリックやセレクトメニューの選択といった操作を実行できます。

| メソッド                      | 内容                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| `click(label)`                | ラベルが一致するボタンを押す。`getButton` や `getMenuItem` で取り出したものも渡せる |
| `select(placeholder, values)` | セレクトメニューで値を選ぶ                                                          |
| `submitModal(values)`         | 開いている modal に、入力欄の `name` ごとの値を入れて送る                           |
| `closeModal()`                | modal を閉じる（Discord には何も送られない）                                        |

OverflowMenu の項目は、ラベルを渡しても押せません。`user.click(screen.getMenuItem("削除"))` のように取り出してから渡します。Discord ではメニューを開いてから項目を選ぶので、ボタンとメニューの項目をテストの上でも区別するためです。

どの操作も、第 2 引数（`select` は第 3 引数）の `as` で操作するユーザーを変えられます。この指定は、`access` を確かめるテストで使います。次の例では、コマンドを実行した人以外がボタンを押したときの挙動を確かめています。

```tsx
test("コマンドを実行した人以外が押しても値は変わらず、その人にだけエラーが届く", async () => {
  const { screen, user } = await renderView(Counter, { label: "カウンター" });

  await user.click("+1", { as: OTHER_USER });

  expect({ value: screen.getByText(/^現在の値/), ephemerals: screen.ephemerals() }).toStrictEqual({
    value: "現在の値: 0",
    ephemerals: ["このメッセージを操作できるのは、コマンドを実行した人だけです。"],
  });
});
```

`UserSelect` などで値を選ぶときは、Discord が付ける解決済みの情報を `resolved` で渡します。

```tsx
await user.select("担当者を選ぶ", [OTHER_USER.id], {
  resolved: { users: { [OTHER_USER.id]: { ...OTHER_USER, global_name: "ほか" } } },
});
```

modal をテストするときは、ボタンで開いてから `submitModal` で入力内容を送ります。

```tsx
  test("modal で入力した内容を表示する", async () => {
    const { screen, user } = await renderView(Profile, {});

    await user.click("編集");
    const title = screen.modal?.title;
    await user.submitModal({ nickname: "ねこ", bio: "よろしく" });
```

## 後から届く更新を待つ

`user` の操作は、最初の応答が返った時点で終わります。`flush` の後の更新、自動の defer の後の更新、`Suspense` の差し替えは webhook での編集として後から届きます。`renderView` は Discord の REST API のモックを使い、webhook での編集も本物と同じ流れで画面に反映します。

特定の表示が差し替わるのを待つときは、`find...` メソッドを使います。

```tsx
  test("時間のかかる集計は、先に「集計中」で表示し、できしだい差し替える", async () => {
    const { screen } = await renderView(ServerStatus, { delayMs: DELAY_MS });
    const first = screen.texts();

    const stats = await screen.findByText(/^💬 直近 24 時間の発言: \*\*/);
```

一方、特定の表示ではなく応答の後の処理がすべて終わるまで待ちたいときは、`renderView` が返す `settle()` を呼び出します。

```tsx
const { screen, user, settle } = await renderView(ServerStatus, { delayMs: DELAY_MS });

await user.click("再試行");
await settle();
```

時間のかかる処理を含む view は、前の `ServerStatus` の例にある `delayMs` のように時間を props で受け取り、テストでは短くすると速く終わります。`deferAfterMs` を小さくすると、自動の defer や `Suspense` の fallback もテストできます（最初の描画も、本物のコマンドの返信と同じく、描画を始めてから `deferAfterMs` から 500 ミリ秒を引いた時間が経つまで `Suspense` の中身を待ちます）。

```tsx
const { screen, user } = await renderView(SlowCounter, { durationMs: 50 }, { deferAfterMs: 10 });

await user.click("+1");
const first = screen.texts();
const after = await screen.findByText("1");
```

## `renderCommand`

スラッシュコマンドの handler は、`renderCommand(name, options)` でテストします。`createInteractionHandler` と同じ振り分けでコマンドを実行し、その返信を `renderView` と同じ `screen`・`user`・`settle` で調べて操作できます。最初の応答は `response` で受け取れます。

```ts
test("initial オプションの値から数え、返信のボタンも操作できる", async () => {
  const { screen, user } = await renderCommand("counter", {
    views: [Counter],
    commands,
    options: [{ name: "initial", type: 4, value: 5 }],
  });

  await user.click("+1");

  expect(screen.getByText(/^現在の値/)).toBe("現在の値: 6");
});
```

`options` には、`createDisact` のオプションに加えて、次のものを渡します。

| オプション | 内容                                                                          |
| ---------- | ----------------------------------------------------------------------------- |
| `views`    | 返信で描画する view（必須）                                                   |
| `commands` | `createInteractionHandler` に渡すものと同じ、コマンド名ごとの handler（必須） |
| `options`  | コマンドのオプション（discord-api-types の形）                                |
| `resolved` | `user` などのオプションで指定したものの解決済みの情報                         |
| `user`     | コマンドを実行して操作するユーザー。省略時は `TEST_USER`                      |
| `guildId`  | 指定するとサーバー内の操作になり、`member` が入る                             |

処理が遅れて defer した返信は、webhook での編集で画面に反映されるので、`findByText` などで待ちます。`defineCommand` のコマンドなら、開いた modal が `screen.modal` に入り、`user.submitModal` で送信できます。

## 低レベルの API

`renderView` と `renderCommand` で足りない場合のために、次の API も公開しています。

- `createCommandInteraction`・`createComponentInteraction`・`createModalSubmitInteraction`: テスト用の interaction の JSON を組み立てる
- `createMockRest`: Discord の REST API のモック。`createDisact` の `rest.fetch` に渡し、interaction token ごとに webhook と callback の処理を登録する。処理はどれも省略でき、省略したものは受け付けるだけにします。元のメッセージ（`GET @original`）は、`getOriginal` を省略するとモックが覚えている内容を返します
- `createTestSession`: `renderView` より前からある、メッセージの JSON を直接扱うテスト用のセッション
- `decodeCustomId`: `custom_id` の中身（view の名前・バージョン・props・state）を読む

Gateway の handler は、`createMockRest` で callback エンドポイントを受けてテストできます。

```ts
  test("コマンドの応答を callback エンドポイントに送る", async () => {
    const rest = createMockRest();
    const responses: InteractionResponse[] = [];
    // callback だけを見るので、webhook の処理は省略する
    rest.register("gateway-token", { callback: (response) => responses.push(response) });
    const gateway = createCounterGateway({ fetch: rest.fetch });

    const result = await gateway.handle(
      createCommandInteraction({ name: "counter", token: "gateway-token" }),
    );
    await gateway.drain();
```
