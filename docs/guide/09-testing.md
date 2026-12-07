# テスト

`disact/testing` の `renderView` で view を描画し（コマンドから始めるときは `renderCommand`）、表示されている文字やボタンのラベルで部品を探して操作できます。Discord にも Bot のサーバーにもつながずに、view の振る舞いを確かめられます。書き方は React Testing Library に似せています。

テストランナーは問いません。以下の例は Vitest で書いています。

## `renderView`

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

`renderView(view, props, options)` は、view をスラッシュコマンドへの返信として描画し、`screen`・`user`・`settle` を返します。内部で `createDisact` を呼ぶので、view を登録する必要はありません。`options` には `createDisact` のオプション（`dev`・`deferAfterMs`・`messages` など）も渡せます。`store` を省略するとメモリ上のストアを使うので、`storage: "store"` の view もそのまま描画できます。

| オプション | 内容                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------- |
| `user`     | 操作するユーザー。省略時は `TEST_USER`                                                   |
| `invoker`  | コマンドを実行したユーザー。省略時は `user`。`null` ならコマンドへの応答でないメッセージ |
| `guildId`  | 指定するとサーバー内の操作になり、`member` が入る                                        |
| `views`    | 一緒に登録する view                                                                      |

## 部品を探す（`screen`）

| メソッド                                   | 内容                                                             |
| ------------------------------------------ | ---------------------------------------------------------------- |
| `texts()`                                  | `TextDisplay` の本文（Markdown）を表示順に返す                   |
| `getByText` / `queryByText` / `findByText` | 照合（文字列か正規表現）に一致する本文を返す                     |
| `getButton` / `queryButton` / `findButton` | ラベルが一致するボタン（ラベル・スタイル・無効かなど）を返す     |
| `getSelect` / `querySelect`                | placeholder が一致する（省略時は最初の）セレクトメニューを返す   |
| `ephemerals()`                             | 本人にだけ見えるメッセージ（エラーなど）の本文を、届いた順に返す |
| `modal`                                    | 開いている modal                                                 |
| `files()`                                  | メッセージの添付ファイル                                         |
| `message`                                  | 表示中のメッセージの JSON                                        |
| `debug()`                                  | メッセージと modal の構造をテキストで返す                        |

`get...` は見つからなければ例外を投げ、例外のメッセージに `debug()` の出力を含めます。`query...` は `undefined` を返します。`find...` は見つかるまで待ちます（既定で 1000 ミリ秒）。

## 操作する（`user`）

| メソッド                      | 内容                                                      |
| ----------------------------- | --------------------------------------------------------- |
| `click(label)`                | ラベルが一致するボタンを押す                              |
| `select(placeholder, values)` | セレクトメニューで値を選ぶ                                |
| `submitModal(values)`         | 開いている modal に、入力欄の `name` ごとの値を入れて送る |
| `closeModal()`                | modal を閉じる（Discord には何も送られない）              |

どの操作も、第 2（`select` は第 3）引数の `as` で操作するユーザーを変えられます。`access` を確かめるテストに使います。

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

`UserSelect` などで選ぶときは、Discord が付ける解決済みの情報を `resolved` で渡します。

```tsx
await user.select("担当者を選ぶ", [OTHER_USER.id], {
  resolved: { users: { [OTHER_USER.id]: { ...OTHER_USER, global_name: "ほか" } } },
});
```

modal は、ボタンで開いてから `submitModal` で送ります。

```tsx
  test("modal で入力した内容を表示する", async () => {
    const { screen, user } = await renderView(Profile, {});

    await user.click("編集");
    const title = screen.modal?.title;
    await user.submitModal({ nickname: "ねこ", bio: "よろしく" });
```

## 後から届く更新を待つ

操作は、最初の応答が返った時点で終わります。`flush` の後の更新、自動の defer の後の更新、`Suspense` の差し替えは webhook での編集として後から届くので、`find...` で表示を待つか、`settle()` で応答の後の処理がすべて終わるのを待ちます。`renderView` は Discord の REST API のモックを使い、webhook での編集も本物と同じ流れで画面に反映します。

```tsx
  test("時間のかかる集計は、先に「集計中」で表示し、できしだい差し替える", async () => {
    const { screen } = await renderView(ServerStatus, { delayMs: DELAY_MS });
    const first = screen.texts();

    const stats = await screen.findByText(/^💬 直近 24 時間の発言: \*\*/);
```

```tsx
const { screen, user, settle } = await renderView(ServerStatus, { delayMs: DELAY_MS });

await user.click("再試行");
await settle();
```

時間のかかる処理を含む view は、上の `delayMs` のように時間を props で受け取り、テストでは短くすると速く終わります。`deferAfterMs` を小さくすると、自動の defer や `Suspense` の fallback もテストできます（最初の描画も、本物のコマンドの返信と同じく `deferAfterMs` から 500 ミリ秒を引いた時刻まで `Suspense` の中身を待ちます）。

```tsx
const { screen, user } = await renderView(SlowCounter, { durationMs: 50 }, { deferAfterMs: 10 });

await user.click("+1");
const first = screen.texts();
const after = await screen.findByText("1");
```

## 添付ファイル

`screen.files()` で添付ファイルの中身を確かめられます。`dev: true` にすると、`attachment://` の参照先が `files` にあるかも確かめます。

```tsx
// dev: true にすると、attachment:// の参照先が files にあるかも確かめる
const { screen } = await renderView(SalesReport, { values: [10, 20] }, { dev: true });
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

`renderView` と `renderCommand` で足りない場合のために、次のものも公開しています。

- `createCommandInteraction`・`createComponentInteraction`・`createModalSubmitInteraction`: テスト用の interaction の JSON を組み立てる
- `createMockRest`: Discord の REST API のモック。`createDisact` の `rest.fetch` に渡し、interaction token ごとに webhook と callback の処理を登録する。処理はどれも省略でき、省略したものは受け付けるだけにします。元のメッセージ（`GET @original`）は、`getOriginal` を省略するとモックが覚えている内容を返します
- `createTestSession`: `renderView` より前からある、メッセージの JSON を直接扱うテスト用のセッション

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

custom_id の中身（view の名前・バージョン・props・state）は `decodeCustomId` で読めます。
