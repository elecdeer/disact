import { describe, expect, test } from "vite-plus/test";
import { ActionRow, Button, Suspense, TextDisplay, useState } from "../index.ts";
import type { DisactNode } from "./element.ts";
import { expandSuspense, type RenderedNode } from "./host.ts";
import { createRenderer } from "./renderer.ts";

/**
 * 描画結果の TextDisplay の文字列を取り出す。
 */
const texts = (nodes: readonly RenderedNode[]): string[] =>
  expandSuspense(nodes).flatMap((node) =>
    node.kind === "text" ? [node.value] : [node.children.map((c) => texts([c]).join("")).join("")],
  );

/**
 * gate が解決するまで描画が終わらない async コンポーネントを作る。
 */
const createSlow = () => {
  const gate = Promise.withResolvers<void>();
  const Slow = async (): Promise<DisactNode> => {
    await gate.promise;
    return <TextDisplay>中身</TextDisplay>;
  };
  return { Slow, gate };
};

describe("Suspense", () => {
  test("期限に間に合えば fallback を出さずに中身を描画する", async () => {
    const Fast = async (): Promise<DisactNode> => <TextDisplay>中身</TextDisplay>;
    const renderer = createRenderer();

    const tree = await renderer.render(
      <Suspense fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <Fast />
      </Suspense>,
      { deadline: Date.now() + 1000 },
    );

    expect({ texts: texts(tree), pending: renderer.pending().length }).toStrictEqual({
      texts: ["中身"],
      pending: 0,
    });
  });

  test("期限に間に合わなければ fallback を描画し、中身ができたら差し替える", async () => {
    const { Slow, gate } = createSlow();
    const renderer = createRenderer();

    const tree = await renderer.render(
      <>
        <TextDisplay>前</TextDisplay>
        <Suspense fallback={<TextDisplay>読み込み中</TextDisplay>}>
          <Slow />
        </Suspense>
      </>,
      { deadline: Date.now() },
    );
    const before = texts(tree);
    const [pending] = renderer.pending();
    gate.resolve();
    await pending?.settled;

    expect({ before, after: texts(tree), status: pending?.status() }).toStrictEqual({
      before: ["前", "読み込み中"],
      after: ["前", "中身"],
      status: { kind: "done" },
    });
  });

  test("timeout を指定すると、deadline より早く fallback に切り替える", async () => {
    const { Slow, gate } = createSlow();
    const renderer = createRenderer();

    const tree = await renderer.render(
      <Suspense timeout={0} fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <Slow />
      </Suspense>,
    );
    gate.resolve();

    expect(texts(tree)).toStrictEqual(["読み込み中"]);
  });

  test("deadline も timeout も無ければ中身ができるまで待つ", async () => {
    const { Slow, gate } = createSlow();
    const renderer = createRenderer();

    const rendering = renderer.render(
      <Suspense fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <Slow />
      </Suspense>,
    );
    gate.resolve();

    expect(texts(await rendering)).toStrictEqual(["中身"]);
  });

  test("中身の描画が失敗したら status で分かり、fallback のままにする", async () => {
    const Broken = async (): Promise<DisactNode> => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      throw new Error("取得に失敗しました");
    };
    const renderer = createRenderer();

    const tree = await renderer.render(
      <Suspense fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <Broken />
      </Suspense>,
      { deadline: Date.now() },
    );
    const [pending] = renderer.pending();
    await pending?.settled;

    expect({ texts: texts(tree), status: pending?.status() }).toStrictEqual({
      texts: ["読み込み中"],
      status: { kind: "failed", error: new Error("取得に失敗しました") },
    });
  });

  test("lookup では fallback と中身の両方を描画する", async () => {
    const { Slow, gate } = createSlow();
    const renderer = createRenderer();
    gate.resolve();

    const [node] = await renderer.render(
      <Suspense
        fallback={
          <ActionRow>
            <Button>キャンセル</Button>
          </ActionRow>
        }
      >
        <Slow />
      </Suspense>,
      { mode: "lookup" },
    );

    expect({
      kind: node?.kind,
      fallback: node?.kind === "suspense" ? node.fallback.length : undefined,
      content: node?.kind === "suspense" ? texts(node.content ?? []) : undefined,
    }).toStrictEqual({ kind: "suspense", fallback: 1, content: ["中身"] });
  });

  test("描画が終わっていない中身の state は、保存済みの値を引き継ぐ", async () => {
    const gate = Promise.withResolvers<void>();
    const SlowCounter = async (): Promise<DisactNode> => {
      const [count] = useState(0);
      await gate.promise;
      return <TextDisplay>{count}</TextDisplay>;
    };
    const state = { "0/$content/0/0": { "0": 7 } };
    const renderer = createRenderer({ state });

    await renderer.render(
      <Suspense timeout={0} fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <AfterTick>
          <SlowCounter />
        </AfterTick>
      </Suspense>,
    );
    const snapshot = renderer.snapshot();
    gate.resolve();

    expect(snapshot).toStrictEqual(state);
  });
});

describe("描画をまたいで続く Suspense の中身", () => {
  test("前の描画で遅れた中身の中の Suspense は、次の描画の pending に混ざらない", async () => {
    const outer = Promise.withResolvers<void>();
    const { Slow: Inner } = createSlow();
    const Outer = async (): Promise<DisactNode> => {
      await outer.promise;
      return (
        <Suspense fallback={<TextDisplay>内側 読み込み中</TextDisplay>}>
          <Inner />
        </Suspense>
      );
    };
    const renderer = createRenderer();
    await renderer.render(
      <Suspense fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <Outer />
      </Suspense>,
      { deadline: Date.now() },
    );

    await renderer.render(<TextDisplay>次の描画</TextDisplay>, { deadline: Date.now() });
    outer.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(renderer.pending()).toStrictEqual([]);
  });

  test("前の描画で遅れた中身が作った state は、次の描画でまだ読み込み中なら消さない", async () => {
    const gate = Promise.withResolvers<void>();
    const SlowCounter = async (): Promise<DisactNode> => {
      const [count] = useState(0);
      await gate.promise;
      return <TextDisplay>{count}</TextDisplay>;
    };
    const state = { "0/$content/0/0": { "0": 7 } };
    const renderer = createRenderer({ state });
    const root = (
      <Suspense timeout={0} fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <AfterTick>
          <SlowCounter />
        </AfterTick>
      </Suspense>
    );

    await renderer.render(root);
    // 前の描画の AfterTick が終わり、SlowCounter が state を持った状態で読み込みを続ける
    await new Promise((resolve) => setTimeout(resolve, 20));
    await renderer.render(root);
    const snapshot = renderer.snapshot();
    gate.resolve();

    expect(snapshot).toStrictEqual(state);
  });

  test("前の描画で遅れた中身の state は、今の表示に無ければ保存しない", async () => {
    const state = { "0/$content/0/0": { "0": 7 } };
    const renderer = createRenderer({ state });
    const Counter = (): DisactNode => {
      const [count] = useState(0);
      return <TextDisplay>{count}</TextDisplay>;
    };

    await renderer.render(
      <Suspense timeout={0} fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <AfterTick>
          <Counter />
        </AfterTick>
      </Suspense>,
    );
    await renderer.render(<TextDisplay>Suspense の無い表示</TextDisplay>);
    // 前の描画の中身が、次の描画の後に Counter を描画する
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(renderer.snapshot()).toStrictEqual({});
  });
});

/**
 * 子の描画を 1 回分遅らせる（子の state の復元が、応答の時点ではまだ行われない状況を作る）。
 */
const AfterTick = async (props: { children?: DisactNode }): Promise<DisactNode> => {
  await new Promise((resolve) => setTimeout(resolve, 10));
  return props.children;
};
