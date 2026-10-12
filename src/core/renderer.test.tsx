import { describe, expect, test } from "vite-plus/test";
import { Button, Section, TextDisplay, Thumbnail } from "../index.ts";
import type { DisactNode } from "./element.ts";
import { DisactError } from "./errors.ts";
import type { RenderedNode } from "./host.ts";
import { mdText } from "./markdown.ts";
import { renderToTree } from "./renderer.ts";

/**
 * 描画結果を、検証しやすい「名前・位置・子」の形に変換する。
 */
function outline(nodes: readonly RenderedNode[]): unknown[] {
  return nodes.map((node) =>
    node.kind === "text"
      ? { text: node.value, markdown: node.markdown }
      : {
          host: node.definition.name,
          path: node.path.map((segment) => `${segment.name}[${segment.id}]`).join(" > "),
          children: outline(node.children),
          ...(Object.keys(node.slots).length > 0
            ? {
                slots: Object.fromEntries(
                  Object.entries(node.slots).map(([name, slot]) => [name, outline(slot)]),
                ),
              }
            : {}),
        },
  );
}

describe("renderToTree", () => {
  test("関数コンポーネントと Fragment を展開して host 要素だけのツリーにする", () => {
    function Greeting(props: { name: string }) {
      return (
        <>
          <TextDisplay>こんにちは {props.name}</TextDisplay>
          <TextDisplay>{mdText`**ようこそ**`}</TextDisplay>
        </>
      );
    }

    const tree = renderToTree(<Greeting name="太郎" />);

    expect(outline(tree)).toStrictEqual([
      {
        host: "TextDisplay",
        path: "Greeting[0] > Fragment[0] > TextDisplay[0]",
        children: [
          { text: "こんにちは ", markdown: false },
          { text: "太郎", markdown: false },
        ],
      },
      {
        host: "TextDisplay",
        path: "Greeting[0] > Fragment[0] > TextDisplay[1]",
        children: [{ text: "**ようこそ**", markdown: true }],
      },
    ]);
  });

  test("条件付き描画で要素が消えても、後ろの兄弟の位置は変わらない", () => {
    function Panel(props: { showHeader: boolean }) {
      return (
        <>
          {props.showHeader && <TextDisplay>header</TextDisplay>}
          <Button>ok</Button>
        </>
      );
    }

    const paths = [true, false].map((showHeader) =>
      renderToTree(<Panel showHeader={showHeader} />).flatMap((node) =>
        node.kind === "host" ? [node.path.at(-1)?.id] : [],
      ),
    );

    expect(paths).toStrictEqual([["0", "1"], ["1"]]);
  });

  test("配列の要素は key があれば key で、無ければ配列内の位置で識別する", () => {
    const items = ["a", "b"];

    const tree = renderToTree(
      <>
        <TextDisplay>head</TextDisplay>
        {items.map((item) => (
          <Button key={item}>{item}</Button>
        ))}
        {[<Button>x</Button>]}
      </>,
    );

    expect(tree.map((node) => (node.kind === "host" ? node.path.at(-1)?.id : null))).toStrictEqual([
      "0",
      "1.k:a",
      "1.k:b",
      "2.0",
    ]);
  });

  test("slot に渡した要素も描画し、子とは別の位置として扱う", () => {
    const tree = renderToTree(
      <Section accessory={<Thumbnail url="https://example.com/a.png" />}>
        <TextDisplay>本文</TextDisplay>
      </Section>,
    );

    expect(outline(tree)).toStrictEqual([
      {
        host: "Section",
        path: "Section[0]",
        children: [
          {
            host: "TextDisplay",
            path: "Section[0] > TextDisplay[0]",
            children: [{ text: "本文", markdown: false }],
          },
        ],
        slots: {
          accessory: [
            {
              host: "Thumbnail",
              path: "Section[0] > @accessory[@accessory] > Thumbnail[0]",
              children: [],
            },
          ],
        },
      },
    ]);
  });

  test("null・undefined・boolean は何も描画しない", () => {
    const tree = renderToTree([null, undefined, true, false, "text"]);

    expect(outline(tree)).toStrictEqual([{ text: "text", markdown: false }]);
  });

  test("描画できない値があればエラーにする", () => {
    expect(() => renderToTree([{ not: "element" }])).toThrowError(
      new DisactError("描画できない値です: [object Object]", []),
    );
  });

  test("非同期コンポーネントはまだ描画できない", () => {
    async function Async(): Promise<DisactNode> {
      return <TextDisplay>x</TextDisplay>;
    }

    expect(() => renderToTree(<Async />)).toThrowError(
      "Async[0]: 非同期コンポーネントはまだサポートされていません",
    );
  });
});
