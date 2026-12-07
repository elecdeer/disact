# 応答と時間制限

Discord は、interaction を受け取ってから 3 秒以内に最初の応答を求めます。disact は処理がこの期限に間に合わないときに自動で先に応答（defer）し、続きを webhook でのメッセージの編集で反映します。handler の途中で `flush` を呼ぶと、途中の状態を明示的に表示できます。

## 1 回の操作の流れ

ボタンが押されると、disact は次の順に処理します。

1. custom_id から view と、押された部品の位置を取り出す
2. 保存した props と state で描画し、押された部品の handler を探す
3. handler を実行する
4. 変わった state で描画し直し、state を保存する
5. 描画したメッセージで応答する（type 7 UPDATE_MESSAGE）

最初の応答は 1 回しか送れないので、2 回目以降の更新は interaction の webhook（`PATCH /webhooks/{application}/{token}/messages/@original`）で送ります。webhook は interaction token で認証するので、Bot のトークンは要りません。interaction token の有効期限は 15 分です。

## 自動の defer

上の 3〜5 が `deferAfterMs`（既定は 2000 ミリ秒）を過ぎても終わらなければ、disact はメッセージを変えずに先に応答（type 6 DEFERRED_UPDATE_MESSAGE）し、処理が終わったら webhook でメッセージを編集します。handler の書き方は変わりません。

```tsx
/** flush しない遅い handler。deferAfterMs を過ぎると自動で defer される */
export const SlowCounter = defineView("slow-counter", (props: { durationMs: number }) => {
  const [count, setCount] = useState(0);
  return (
    <>
      <TextDisplay>{count}</TextDisplay>
      <ActionRow>
        <Button
          onClick={async () => {
            await runDeploy(props.durationMs);
            setCount(count + 1);
          }}
        >
          +1
        </Button>
      </ActionRow>
    </>
  );
});
```

defer した後の処理は、応答を返した後も続きます。そのため、Workers では `ctx.waitUntil`、Node.js では `createBackgroundTasks` の `waitUntil` を handler に渡してください（[README](../../README.md#実行環境ごとの始め方)）。渡さないと、Workers では応答を返した時点で処理が打ち切られることがあります。

`deferAfterMs` は `createDisact` のオプション（ボタンや modal の操作）と、`createInteractionHandler`・`createGatewayHandler` のオプション（コマンド）で別々に指定します。

## `flush`

handler の途中で `e.flush()` を呼ぶと、その時点の state で描画して応答します。時間のかかる処理の前に「処理中」と表示したいときに使います。

```tsx
/** flush で途中経過を先に表示する */
export const Deploy = defineView("deploy", (props: { durationMs: number }) => {
  const [status, setStatus] = useState<"idle" | "running" | "done">("idle");
  return (
    <>
      <TextDisplay>
        {status === "idle" ? "未実行" : status === "running" ? "⏳ デプロイ中…" : "✅ 完了"}
      </TextDisplay>
      <ActionRow>
        <Button
          disabled={status === "running"}
          onClick={async (e) => {
            setStatus("running");
            // ここまでの state で描画して応答する
            await e.flush();
            await runDeploy(props.durationMs);
            // flush の後の更新は、webhook でメッセージを編集して反映する
            setStatus("done");
          }}
        >
          デプロイ
        </Button>
      </ActionRow>
    </>
  );
});
```

1 回目の `flush` は最初の応答になり、2 回目以降の `flush` と handler の終わりの更新は webhook での編集になります。`flush` のたびに state を保存するので、表示されているボタンは、その時点の state で操作できます。上の例では、デプロイ中に二重に押されないよう、ボタンを `disabled` にしています。

`flush` や自動の defer で応答した後は、modal を開けません（[modal](06-modal.md)）。

## コマンドの defer

スラッシュコマンドの handler も、`deferAfterMs` を過ぎたら先に応答（type 5 DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE、「考え中…」の表示）し、handler が返したメッセージで webhook から返信を編集します。defer の時点では返信の内容が分からないので、本人にだけ見せる返信にするかを、コマンドの定義で先に指定します。

```ts
  // 処理が遅れて defer したときも本人にだけ見せるよう、ephemeral を定義にも書く
  secret: {
    handle: (_, { reply }) => reply(Counter, { initial: 0 }, { ephemeral: true }),
    ephemeral: true,
  },
```

defer した後に、handler がメッセージ以外の応答（modal など）を返すとエラーになります。

## 応答の期限に関わる制約

- 自動の defer は、handler と描画の遅さにだけ対応します。添付ファイルのアップロードも 3 秒の期限に含まれるので、大きなファイルを添付するときは、先に `flush` で応答してから添付してください（[ファイル添付](07-files.md)）
- データの取得を待つ間に一部だけを先に表示したいときは、[Suspense](05-suspense.md) を使います
