import { describe, expect, test, vi } from "vite-plus/test";
import { ActionRow, Button, ErrorBoundary, TextDisplay, useState } from "../index.ts";
import { createDisact } from "../runtime/app.ts";
import { defineView } from "../runtime/view.ts";
import { createTestSession } from "../testing/index.ts";
import type { DisactNode } from "./element.ts";
import { expandSuspense, type RenderedNode } from "./host.ts";
import { createRenderer, renderToTree } from "./renderer.ts";

/**
 * 描画結果の TextDisplay の文字列を取り出す。
 */
const texts = (nodes: readonly RenderedNode[]): string[] =>
  expandSuspense(nodes).flatMap((node) =>
    node.kind === "text" ? [node.value] : [node.children.map((c) => texts([c]).join("")).join("")],
  );

const Broken = (): DisactNode => {
  throw new Error("壊れました");
};

const BrokenAsync = async (): Promise<DisactNode> => {
  await Promise.resolve();
  throw new Error("取得に失敗しました");
};

const errorText = (error: unknown) => (
  <TextDisplay>エラー: {error instanceof Error ? error.message : String(error)}</TextDisplay>
);

describe("ErrorBoundary", () => {
  test("子の描画で例外が起きたら fallback を描画し、onError に渡す", async () => {
    const onError = vi.fn();

    const tree = await renderToTree(
      <>
        <TextDisplay>前</TextDisplay>
        <ErrorBoundary fallback={errorText} onError={onError}>
          <Broken />
        </ErrorBoundary>
        <TextDisplay>後</TextDisplay>
      </>,
    );

    expect({
      texts: texts(tree),
      errors: onError.mock.calls.map(([e]) => String(e)),
    }).toStrictEqual({
      texts: ["前", "エラー: 壊れました", "後"],
      errors: ["Error: 壊れました"],
    });
  });

  test("async コンポーネントの失敗も捕まえる", async () => {
    const tree = await renderToTree(
      <ErrorBoundary fallback={errorText}>
        <BrokenAsync />
      </ErrorBoundary>,
    );

    expect(texts(tree)).toStrictEqual(["エラー: 取得に失敗しました"]);
  });

  test("例外が起きなければ子をそのまま描画する", async () => {
    const tree = await renderToTree(
      <ErrorBoundary fallback={<TextDisplay>fallback</TextDisplay>}>
        <TextDisplay>中身</TextDisplay>
      </ErrorBoundary>,
    );

    expect(texts(tree)).toStrictEqual(["中身"]);
  });

  test("一番近い ErrorBoundary が捕まえる", async () => {
    const tree = await renderToTree(
      <ErrorBoundary fallback={<TextDisplay>外</TextDisplay>}>
        <TextDisplay>外の中身</TextDisplay>
        <ErrorBoundary fallback={<TextDisplay>内</TextDisplay>}>
          <Broken />
        </ErrorBoundary>
      </ErrorBoundary>,
    );

    expect(texts(tree)).toStrictEqual(["外の中身", "内"]);
  });

  test("ErrorBoundary が無ければ例外はそのまま伝わる", async () => {
    await expect(renderToTree(<Broken />)).rejects.toThrowError("壊れました");
  });

  test("失敗した子と、その兄弟の state は保存しない", async () => {
    const Counter = () => {
      const [count] = useState(1);
      return <TextDisplay>{count}</TextDisplay>;
    };
    const renderer = createRenderer({ state: { "0/$content/0": { "0": 5 } } });

    await renderer.render(
      <ErrorBoundary fallback={<TextDisplay>fallback</TextDisplay>}>
        <Counter />
        <BrokenAsync />
      </ErrorBoundary>,
    );

    expect(renderer.snapshot()).toStrictEqual({});
  });

  test("view の中で使うと、fallback のボタンも操作できる", async () => {
    const Flaky = defineView("flaky", () => {
      const [retries, setRetries] = useState(0);
      const Data = (): DisactNode => {
        if (retries < 1) throw new Error("一時的なエラー");
        return <TextDisplay>データ</TextDisplay>;
      };
      return (
        <ErrorBoundary
          fallback={
            <>
              <TextDisplay>読み込めませんでした</TextDisplay>
              <ActionRow>
                <Button onClick={() => setRetries((r) => r + 1)}>再試行</Button>
              </ActionRow>
            </>
          }
        >
          <Data />
        </ErrorBoundary>
      );
    });
    const app = createDisact({ views: [Flaky] });
    const session = await createTestSession(app, Flaky, {});
    const before = session.texts();

    await session.click("再試行");

    expect({ before, after: session.texts() }).toStrictEqual({
      before: ["読み込めませんでした"],
      after: ["データ"],
    });
  });
});
