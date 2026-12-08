# ファイル添付

メッセージにファイルを添付するには、ルートの `<Message>` の `files` にファイルを並べ、`File`・`Thumbnail`・`MediaGalleryItem` の `url` から `attachment://<ファイル名>` で参照します。

```tsx
/** 集計結果を画像と CSV で添付する */
export const SalesReport = defineView("sales-report", (props: { values: number[] }) => (
  <Message
    files={[
      // data は文字列・Blob・ArrayBuffer・Uint8Array。関数にするとアップロードするときにだけ呼ばれる
      { name: "chart.png", data: () => renderChart(props.values), description: "売上のグラフ" },
      {
        name: "sales.csv",
        data: ["月,売上", ...props.values.map((v, i) => `${i + 1},${v}`)].join("\n"),
      },
    ]}
  >
    <Container>
      <TextDisplay>
        <h2>月別の売上</h2>
      </TextDisplay>
      {/* files のファイルは attachment://<ファイル名> で参照する */}
      <MediaGallery>
        <MediaGalleryItem url="attachment://chart.png" description="売上のグラフ" />
      </MediaGallery>
      <File url="attachment://sales.csv" />
    </Container>
  </Message>
));
```

## ファイルの指定

`files` の各要素は次のフィールドを持ちます。

| フィールド    | 内容                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| `name`        | ファイル名。メッセージの中で重複できない                                                              |
| `data`        | 中身。`Blob`・`ArrayBuffer`・`Uint8Array`・文字列（UTF-8 のテキスト）か、それを返す関数（async も可） |
| `description` | 代替テキスト（最大 1024 文字）                                                                        |
| `reuse`       | `true` なら、元のメッセージにある同じ名前の添付を使い回す（後述）                                     |

`data` には、上の表にないランタイム固有の型は使えません。ただし Node.js の `Buffer` は `Uint8Array` のサブクラスなので、そのまま渡せます。`data` を関数にすると、アップロードするときにだけ呼ばれ、`reuse` で使い回すときは呼ばれません。そのため、画像の生成のような重い処理を、使い回すときには省けます。

## 参照の規則

- Components V2 のメッセージでは、部品から参照していない添付を Discord は保存せず、表示もしません。添付したファイルは `File` などから参照します
- `TextDisplay` の本文に書いた `attachment://` は参照になりません
- `createDisact({ dev: true })` にすると、参照先が `files` に無い場合にエラーにします。本番では確かめません

## 更新したときの添付

`files` を指定した描画でメッセージを更新すると、以前の添付を置き換えます。disact はボタンの操作のたびに描画し直すので、既定では操作のたびにファイルをアップロードし直します。

中身が変わらないファイルには `reuse: true` を付けます。元のメッセージに同じ名前の添付があればアップロードせずに使い回し、無ければ普通にアップロードします。disact は中身が変わったかどうかを判断できないので、使い回すかどうかを名前だけで決めます。そのため、中身が変わりうるファイルに `reuse` を付けると、古い中身のまま表示され続けます。

```tsx
    <Message
      files={[
        { name: "dice.csv", data: csv, description: `${round} 回目の結果` },
        // 中身が変わらないファイルは reuse で使い回す。同じ名前の添付が元のメッセージにあればアップロードしない。
        // data を関数にすると、アップロードするときにだけ呼ばれる（中に書いた時刻が変わらなければ使い回せている）
        {
          name: "rules.txt",
          data: () =>
            `${props.count} 個のサイコロを振ります。\nアップロード: ${new Date().toISOString()}`,
          description: "ルール",
          reuse: true,
        },
      ]}
    >
```

これは[サンプル Bot の `/dice`](../../examples/bot/src/app.tsx) の一部です。振り直すと `dice.csv` は差し替え、`rules.txt` は最初にアップロードしたものを使い回します。

## 応答の期限との関係

ファイルを添付した最初の応答は、HTTP のレスポンスではなく、callback エンドポイントに `multipart/form-data` で送ります（HTTP には本文の無い 202 を返します）。このアップロードも 3 秒の応答期限に含まれますが、自動の defer はアップロードの遅さには対応しません。大きなファイルを添付するときは、先に `flush` で添付の無い表示を返してから、添付を含む表示に更新します（[応答と時間制限](04-response.md#flush)）。
