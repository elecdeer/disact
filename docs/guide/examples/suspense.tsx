import {
  ActionRow,
  Button,
  defineView,
  type DisactNode,
  ErrorBoundary,
  Suspense,
  TextDisplay,
  useState,
} from "disact";

/**
 * 外部の API からランキングを取得する代わりに、指定した時間だけ待ってから返す。
 */
const fetchRanking = async (delayMs: number, page: number): Promise<string[]> => {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  if (page < 0) throw new Error("ページが不正です");
  return [`${page * 3 + 1} 位: Alice`, `${page * 3 + 2} 位: Bob`, `${page * 3 + 3} 位: Carol`];
};

/** async コンポーネント。hook は最初の await より前に呼ぶ */
const Ranking = async (props: { delayMs: number; page: number }): Promise<DisactNode> => {
  const rows = await fetchRanking(props.delayMs, props.page);
  return <TextDisplay>{rows.join("\n")}</TextDisplay>;
};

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

/** timeout を過ぎたら、応答の期限を待たずに fallback で応答する */
export const QuickRanking = (props: { delayMs: number }): DisactNode => (
  <Suspense timeout={300} fallback={<TextDisplay>読み込み中…</TextDisplay>}>
    <Ranking delayMs={props.delayMs} page={0} />
  </Suspense>
);
