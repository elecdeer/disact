# コンポーネントと JSX

disact のメッセージは、Discord の Components V2 の部品を JSX で組み合わせて書きます。部品は `disact` から import する定数（`Button`・`Container` など）で、HTML のタグではありません。小文字のタグは、`TextDisplay` の中の書式（`<b>`・`<ul>` など）にだけ使います。

## 部品の一覧

| 部品                                                             | 内容                                                                                      |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `Container`                                                      | 子を枠で囲む。`accentColor` で左端の色を付ける                                            |
| `Section`                                                        | 1〜3 個の `TextDisplay` の右に、`accessory` の `Button` か `Thumbnail` を添える           |
| `ActionRow`                                                      | `Button`（最大 5 個）か、セレクトメニュー 1 つを横に並べる                                |
| `TextDisplay`                                                    | Markdown のテキスト                                                                       |
| `Separator`                                                      | 余白と区切り線                                                                            |
| `Thumbnail`・`MediaGallery`・`MediaGalleryItem`                  | 画像や動画                                                                                |
| `File`                                                           | 添付ファイル（[ファイル添付](07-files.md)）                                               |
| `Button`                                                         | ボタン。`style` は `primary`・`secondary`（既定）・`success`・`danger`・`link`・`premium` |
| `StringSelect`・`Option`                                         | 文字列の選択肢から選ぶセレクトメニュー                                                    |
| `UserSelect`・`RoleSelect`・`MentionableSelect`・`ChannelSelect` | ユーザーやロールなどを選ぶセレクトメニュー                                                |
| `Message`                                                        | メッセージ全体の設定（ルートに置く）                                                      |

部品の置き場所や数には Discord の制約（`Section` の子は `TextDisplay` だけ、メッセージ全体で部品は 40 個まで、など）があります。disact は描画するときにこれらを検証し、違反していればエラーにします。

次の view は、部品を組み合わせたお知らせです。

```tsx
/** 部品を組み合わせたお知らせ */
export const Announcement = defineView(
  "announcement",
  (props: { title: string; authorId: string; postedAt: number }) => (
    <Container accentColor={0x5865f2}>
      <Section accessory={<Thumbnail url="https://example.com/icon.png" description="アイコン" />}>
        <TextDisplay>
          <h2>{props.title}</h2>
        </TextDisplay>
        <TextDisplay>
          <Mention user={props.authorId} /> が <Timestamp date={props.postedAt} format="R" /> に投稿
        </TextDisplay>
      </Section>
      <Separator spacing="large" />
      <ActionRow>
        <Button style="link" url="https://example.com">
          詳しく見る
        </Button>
      </ActionRow>
    </Container>
  ),
);
```

ボタンや選択肢のラベルは children に書きます。ラベルに置けるのは文字列と数値だけで、複数置くと連結して 1 つのラベルにします。

## メッセージ全体の設定

メッセージ全体に関わる設定（本人にだけ見せる ephemeral、通知を送らない、メンションで通知する相手、添付ファイル）は、ルートに置いた `<Message>` の props で指定します。`<Message>` を省略すると、既定の設定の `<Message>` で包んだものとして扱います。

メンションで通知する相手は、`allowedMentions` で明示的に指定します。省略すると、本文にメンションを書いても誰にも通知しません。

スラッシュコマンドへの返信を本人にだけ見せる場合は、`reply` の第 3 引数でも指定できます（[interaction の処理](03-interaction.md#コマンド)）。

## 書式

`TextDisplay` の中では、Markdown の書式を要素で書けます。

```tsx
/** 書式を小文字のタグで書く */
export const Formatting = defineView("formatting", () => (
  <TextDisplay>
    <b>太字</b>・<i>斜体</i>・<u>下線</u>・<s>取り消し線</s>・<code>code</code>・
    <Spoiler>ネタバレ</Spoiler>
    <ul>
      <li>項目 1</li>
      <li>
        <a href="https://example.com">リンク</a>
      </li>
    </ul>
    <Subtext>補足</Subtext>
  </TextDisplay>
));
```

この view の本文は、`**太字**・*斜体*・__下線__・~~取り消し線~~・` … `-# 補足` という Markdown になります。

HTML に対応する書式は、小文字のタグで書きます。使えるのは `b`・`i`・`u`・`s`・`code`・`pre`（`lang` でコードブロックの言語を指定）・`a`・`h1`〜`h3`・`blockquote`・`ul`・`ol`・`li`・`br` です。一覧に無いタグは型エラーになり、実行時にもエラーになります。

HTML に対応するタグの無い Discord 固有の書式は、`disact` から import するコンポーネントで書きます。

| コンポーネント | 出力                                                                                |
| -------------- | ----------------------------------------------------------------------------------- |
| `Spoiler`      | `\|\|ネタバレ\|\|`                                                                  |
| `Subtext`      | `-# 小さな文字`                                                                     |
| `Mention`      | `user`・`role`・`channel` のどれか 1 つの ID へのメンション                         |
| `Timestamp`    | 見る人のタイムゾーンで表示される日時。`format` は `t`・`T`・`d`・`D`・`f`・`F`・`R` |
| `CustomEmoji`  | サーバーのカスタム絵文字                                                            |

見出し・リスト・引用など行単位の書式は、行の途中に置いても改行してから書き出します。書式でない要素（`Button` など）を `TextDisplay` の中に置くと、描画するときにエラーになります。

## 文字列のエスケープと `mdText`

disact は、`TextDisplay` の中の文字列を Markdown として解釈されないようエスケープします。そのため、ユーザーの入力をそのまま埋め込んでも、`**` や `<@...>` が書式やメンションになりません。

JSX にリテラルで書いた文字列もエスケープします。JSX を変換した後の値からは、リテラルと `{}` で埋め込んだ値を区別できないためです。Markdown として書きたい部分は、`mdText` タグ付きテンプレートで書きます。`mdText` はリテラル部分をそのまま Markdown として扱い、埋め込んだ値だけをエスケープします。

```tsx
/** 文字列のエスケープと mdText */
export const Escaping = defineView("escaping", (props: { name: string }) => (
  <>
    {/* 文字列の子は Markdown として解釈されないようエスケープされる */}
    <TextDisplay>**{props.name}** さん</TextDisplay>
    {/* mdText では、リテラル部分が Markdown になり、埋め込んだ値だけがエスケープされる */}
    <TextDisplay>{mdText`**${props.name}** さん`}</TextDisplay>
    {/* 信頼できる文字列をそのまま Markdown として使う */}
    <TextDisplay>{rawMarkdown("> 引用")}</TextDisplay>
  </>
));
```

`name` が `*ねこ*` なら、1 つ目は `**` も含めて文字どおりに表示され、2 つ目は「\*ねこ\*」が太字で表示されます。3 つ目の `rawMarkdown` は渡した文字列をエスケープしないので、ユーザーの入力のような信頼できない文字列には使えません。文字列をエスケープだけしたいときは `escapeMarkdown` を使います。

`mdText` と書式の要素は、同じ `TextDisplay` の中で混ぜて使えます。なお、ボタンや選択肢のラベルはエスケープしません。Discord がラベルを Markdown として表示しないためです。

## 配列から描画するときの `key`

配列から要素を描画するときは、要素ごとに一意な `key` を付けます。

```tsx
/** 配列から描画するときは key を付ける */
export const TodoList = defineView(
  "todo-list",
  (props: { todos: { id: string; title: string }[] }) => (
    <Container>
      {props.todos.map((todo) => (
        <Section key={todo.id} accessory={<Button onClick={() => {}}>完了</Button>}>
          <TextDisplay>{todo.title}</TextDisplay>
        </Section>
      ))}
    </Container>
  ),
);
```

disact は、押されたボタンのツリー上の位置を custom_id に入れておき、interaction が届いたらその位置で handler を探します。`key` が無ければ位置に配列の添字を使うので、メッセージを送った後に配列の要素が増減すると、同じ添字が別の要素を指し、別の要素のボタンの handler を実行してしまいます。`key` があれば位置に `key` を使うので、要素が増減しても同じ要素の handler が見つかります。

`createDisact({ dev: true })` にすると、`key` の無い配列を警告します。同じ `key` の重複は、`dev` によらずエラーです。

## 関数コンポーネント

部品をまとめる関数コンポーネントは、React と同じく、props を受け取って要素を返す関数で書きます。中で hooks も使えます。async 関数でも書けますが、その場合の描画の待ち方は [Suspense と ErrorBoundary](05-suspense.md) で説明します。

## Discord の新しい部品を使う

disact がまだ対応していない部品は、`<Raw component={...} />` でコンポーネントの JSON をそのまま差し込めます。disact は `Raw` の中身を検証しません。
