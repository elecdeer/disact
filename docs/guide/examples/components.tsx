import {
  ActionRow,
  Button,
  Container,
  defineView,
  Mention,
  mdText,
  rawMarkdown,
  Section,
  Separator,
  Spoiler,
  Subtext,
  TextDisplay,
  Thumbnail,
  Timestamp,
} from "disact";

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
