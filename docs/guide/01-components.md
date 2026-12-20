# コンポーネントと JSX

disact のメッセージは、Discord の Components V2 の部品を JSX で組み合わせて書きます。部品は `disact` から import する定数（`Button`・`Container` など）で、HTML のタグではありません。小文字のタグは、`TextDisplay` の中の書式（`<b>`・`<ul>` など）にだけ使います。

## 部品の一覧

| 部品                                                             | 内容                                                                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `Container`                                                      | 子を枠で囲む。`accentColor` で左端の色を付ける                                                          |
| `Section`                                                        | 1〜3 個の `TextDisplay` の右に、`accessory` の `Button`・`OverflowMenu`・`Thumbnail` を添える           |
| `ActionRow`                                                      | `Button` と `OverflowMenu`（合わせて最大 5 個）か、セレクトメニュー 1 つを横に並べる                    |
| `Collapsible`・`CollapsibleItem`                                 | 見出しを押して開閉できる項目（1〜10 個）。メッセージの直下か `Container` の中に置く                     |
| `TextDisplay`                                                    | Markdown のテキスト                                                                                     |
| `Separator`                                                      | 余白と区切り線                                                                                          |
| `Thumbnail`・`MediaGallery`・`MediaGalleryItem`                  | 画像や動画。`Thumbnail` は `size` で大きさを選べる                                                      |
| `File`                                                           | 添付ファイル（[ファイル添付](07-files.md)）                                                             |
| `Button`                                                         | ボタン。`style` は `primary`・`secondary`（既定）・`success`・`danger`・`link`・`premium`               |
| `OverflowMenu`・`MenuGroup`・`MenuItem`                          | 押すと項目（合わせて最大 8 個）の一覧を開くボタン。`MenuItem` は `Button` と同じく `onClick` を受け取る |
| `StringSelect`・`Option`                                         | 文字列の選択肢から選ぶセレクトメニュー                                                                  |
| `UserSelect`・`RoleSelect`・`MentionableSelect`・`ChannelSelect` | ユーザーやロールなどを選ぶセレクトメニュー                                                              |
| `Message`                                                        | メッセージ全体の設定（ルートに置く）                                                                    |

置き場所や数の制約（`Section` の子は `TextDisplay` だけ、メッセージ全体で部品は 40 個まで、など）は描画するときに検証し、違反していればエラーにします。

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

ボタンや選択肢のラベルは children に書きます。ラベルに置けるのは文字列と数値だけで、連結して 1 つのラベルにします。

`Collapsible` の開閉はユーザーの手元だけで起き、Bot には何も届きません。`OverflowMenu` の項目は `MenuGroup` で見出しごとに分けられ、分けない場合は `MenuItem` を直接置けます。

```tsx
/** 開閉できる項目と、ボタンの横に置く追加の操作のメニュー */
export const ReleaseNote = defineView("release-note", () => {
  const [archived, setArchived] = useState(false);
  return (
    <Container>
      <TextDisplay>
        <h2>v3.5 リリース</h2>
      </TextDisplay>
      <Collapsible>
        <CollapsibleItem label="新機能" description="2 件" expanded>
          <TextDisplay>新しいステージを追加しました</TextDisplay>
        </CollapsibleItem>
        <CollapsibleItem label="修正">
          <TextDisplay>起動が遅い問題を修正しました</TextDisplay>
        </CollapsibleItem>
      </Collapsible>
      <ActionRow>
        <Button style="link" url="https://example.com/v3.5">
          詳しく見る
        </Button>
        <OverflowMenu>
          <MenuGroup label="管理">
            <MenuItem disabled={archived} onClick={() => setArchived(true)}>
              アーカイブ
            </MenuItem>
          </MenuGroup>
          <MenuGroup>
            <MenuItem style="link" url="https://example.com/releases">
              過去のリリース
            </MenuItem>
          </MenuGroup>
        </OverflowMenu>
      </ActionRow>
    </Container>
  );
});
```

## メッセージ全体の設定

本人にだけ見せる（ephemeral）、通知を送らない、メンションで通知する相手、添付ファイルは、ルートに置いた `<Message>` の props で指定します。`<Message>` を省略すると、既定の設定で包んだものとして扱います。

`allowedMentions` を省略すると、メンションを書いても誰にも通知しません。通知したい相手は明示的に指定してください。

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

これは `**太字**・*斜体*・__下線__・~~取り消し線~~・` … `-# 補足` という Markdown になります。

HTML に対応する書式は小文字のタグで書きます。使えるのは `b`・`i`・`u`・`s`・`code`・`pre`（`lang` でコードブロックの言語を指定）・`a`・`h1`〜`h3`・`blockquote`・`ul`・`ol`・`li`・`br` です。一覧に無いタグは型エラーになり、実行時にもエラーになります。

Discord 固有の書式はコンポーネントです。

| コンポーネント | 出力                                                                                |
| -------------- | ----------------------------------------------------------------------------------- |
| `Spoiler`      | `\|\|ネタバレ\|\|`                                                                  |
| `Subtext`      | `-# 小さな文字`                                                                     |
| `Mention`      | `user`・`role`・`channel` のどれか 1 つの ID へのメンション                         |
| `Timestamp`    | 見る人のタイムゾーンで表示される日時。`format` は `t`・`T`・`d`・`D`・`f`・`F`・`R` |
| `CustomEmoji`  | サーバーのカスタム絵文字                                                            |

見出し・リスト・引用など行単位の書式は、行の途中に置いても改行してから書き出します。書式でない要素（`Button` など）を `TextDisplay` の中に置くと、描画するときにエラーになります。

## 文字列のエスケープと `mdText`

`TextDisplay` の中の文字列は、Markdown として解釈されないようエスケープします。ユーザーの入力をそのまま埋め込んでも、`**` や `<@...>` が書式やメンションになりません。

JSX にリテラルで書いた文字列もエスケープの対象です。実行時には、リテラルと `{}` で埋め込んだ値を区別できないためです。Markdown として書きたい部分は、`mdText` タグ付きテンプレートで書きます。`mdText` はリテラル部分をそのまま Markdown として扱い、埋め込んだ値だけをエスケープします。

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

`name` が `*ねこ*` なら、1 つ目は `**` も含めて文字どおりに、2 つ目は「\*ねこ\*」が太字で表示されます。`rawMarkdown` は渡した文字列をエスケープしないので、ユーザーの入力など信頼できない文字列には使わないでください。エスケープだけをしたいときは `escapeMarkdown` を使います。

`mdText` と書式の要素は混ぜて使えます。ボタンや選択肢のラベルは Discord が Markdown として表示しないので、エスケープしません。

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

disact は、押されたボタンの handler をツリー上の位置で探し、その位置を custom_id に入れています。位置に配列の添字を使うと、メッセージを送った後に配列の要素が増減したとき、別の要素のボタンの handler を実行してしまいます。`key` があれば位置に `key` を使うので、要素が増減しても同じ要素の handler が見つかります。`createDisact({ dev: true })` にすると、`key` の無い配列を警告します。同じ `key` の重複は常にエラーです。`key` は文字列にして比べるので、数の `1` と文字列の `"1"` も重複になります。

## 関数コンポーネント

部品をまとめた関数コンポーネントは、React と同じように props を受け取って要素を返す関数で書きます。hooks も使えます。async 関数で書くこともでき、その場合は [Suspense と ErrorBoundary](05-suspense.md) で説明する扱いになります。

## Discord の新しい部品を使う

disact がまだ対応していない部品は、`<Raw component={...} />` でコンポーネントの JSON をそのまま差し込めます。中身は検証しません。
