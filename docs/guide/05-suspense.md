# Suspense と ErrorBoundary

外部の API からデータを取得して表示するコンポーネントは、async 関数で書けます。async コンポーネントを `Suspense` で囲むと、取得が応答の期限に間に合わない場合に、先に fallback で応答し、取得できたらメッセージを編集して差し替えます。`ErrorBoundary` で囲むと、描画中の例外を捕まえて、代わりの表示を描画します。

## async コンポーネント

async コンポーネントは、`await` してから要素を返す関数コンポーネントです。ツリーのどの階層にも置けます。兄弟の async コンポーネントは並列に描画します。

```tsx
/** async コンポーネント。hook は最初の await より前に呼ぶ */
const Ranking = async (props: { delayMs: number; page: number }): Promise<DisactNode> => {
  const rows = await fetchRanking(props.delayMs, props.page);
  return <TextDisplay>{rows.join("\n")}</TextDisplay>;
};
```

hook は最初の `await` より前に呼びます。`await` の後に呼ぶと実行時エラーになります。

`Suspense` で囲まない async コンポーネントがあると、disact は描画が終わるまで応答を待ちます。期限を過ぎれば[自動で defer](04-response.md#自動の-defer) するので応答に失敗することはありませんが、描画が終わるまでメッセージは変わりません。

## `Suspense`

```tsx
export const Leaderboard = defineView("leaderboard", (props: { delayMs: number }) => {
  const [page, setPage] = useState(0);
  return (
    <>
      <TextDisplay>
        <h2>ランキング</h2>
      </TextDisplay>
      {/* 応答の期限までに取得できなければ、fallback で先に応答し、取得できたら編集して差し替える */}
      <Suspense fallback={<TextDisplay>読み込み中…</TextDisplay>}>
        <ErrorBoundary
          fallback={(error) => <TextDisplay>取得できませんでした: {String(error)}</TextDisplay>}
        >
          <Ranking delayMs={props.delayMs} page={page} />
        </ErrorBoundary>
      </Suspense>
      <ActionRow>
        <Button onClick={() => setPage(page - 1)}>前へ</Button>
        <Button onClick={() => setPage(page + 1)}>次へ</Button>
      </ActionRow>
    </>
  );
});
```

`Suspense` は、中身の描画を締め切りまで待ちます。

- 締め切りまでに描画できれば、fallback を出さずに、中身を含めて応答します
- 間に合わなければ fallback で応答し、中身ができたら webhook でメッセージを編集して差し替えます。中身は描画し直さずに差し替えるので、データの取得は 1 回で済みます

締め切りは、自動で defer するまでの時間（`deferAfterMs`）から 500 ミリ秒を引いた時刻です。`timeout` を指定すると、締め切りより早く fallback に切り替えます。

```tsx
/** timeout を過ぎたら、応答の期限を待たずに fallback で応答する */
export const QuickRanking = (props: { delayMs: number }): DisactNode => (
  <Suspense timeout={300} fallback={<TextDisplay>読み込み中…</TextDisplay>}>
    <Ranking delayMs={props.delayMs} page={0} />
  </Suspense>
);
```

複数の `Suspense` の中身が近い時刻にできた場合は、200 ミリ秒だけ待ってまとめて編集します。`Suspense` は入れ子にできます。外側の中身ができたら、その中にある内側の `Suspense` を同じように待って差し替えます。

### 差し替えの前に表示が変わった場合

fallback を表示している間に、別の操作（fallback の中のボタンなど）でメッセージが変わることがあります。この場合、disact は古い描画の結果で新しい表示を上書きしないよう、差し替えをやめます。変わったことの検出方法は保存先によって違います。

- `storage: "store"` の view: state を保存するときの revision が競合したらやめる
- `storage: "inline"` の view: 編集の前に今のメッセージを取得し、custom_id がこの操作で表示したものと違えばやめる

`"inline"` の view では、取得と編集のあいだ（数十ミリ秒）に割り込んだ操作は検出できません。この上書きも防ぎたい場合は `storage: "store"` にします。

### 中身の描画が失敗した場合

fallback で応答した後に中身の描画が失敗すると、表示は fallback のまま残り、例外は `onError` に渡されます。失敗を表示したい場合は、中身を `ErrorBoundary` で囲みます。

## `ErrorBoundary`

`ErrorBoundary` は、子の描画中に起きた例外（async コンポーネントの失敗を含む）を捕まえ、子の代わりに `fallback` を描画します。`fallback` を関数にすると、例外を受け取って描画できます。例外を記録したいときは `onError` を渡します。失敗した子の state は保存しません。

上の `Leaderboard` では、取得に失敗するとランキングの代わりに「取得できませんでした」と表示します。ボタンは `ErrorBoundary` の外にあるので、失敗した後もページを切り替えて取得し直せます。`fallback` の中に再試行のボタンを置く例は、[サンプル Bot の `/status`](../../examples/bot/src/app.tsx) にあります。

`ErrorBoundary` が捕まえるのは描画中の例外だけで、handler の中の例外や、描画結果の検証（部品の数の上限など）のエラーは捕まえません。handler の例外は、本人にだけエラーを返して `onError` に渡します（[interaction の処理](03-interaction.md#handler)）。
