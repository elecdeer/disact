import {
  ActionRow,
  Button,
  Collapsible,
  CollapsibleItem,
  Container,
  defineView,
  Mention,
  mdText,
  MenuGroup,
  MenuItem,
  OverflowMenu,
  rawMarkdown,
  Section,
  Separator,
  Spoiler,
  Subtext,
  TextDisplay,
  Thumbnail,
  Timestamp,
  useState,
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
