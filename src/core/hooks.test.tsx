import { describe, expect, test, vi } from "vite-plus/test";
import { Button, TextDisplay } from "../index.ts";
import type { DisactNode } from "./element.ts";
import { createContext, type SetState, useContext, useMemo, useState } from "./hooks.ts";
import { expandSuspense, type RenderedNode } from "./host.ts";
import { createRenderer, renderToTree } from "./renderer.ts";

/**
 * 描画結果の文字列を連結して取り出す。
 */
const texts = (nodes: readonly RenderedNode[]): string[] => {
  return expandSuspense(nodes).flatMap((node) =>
    node.kind === "text" ? [node.value] : [node.children.map((c) => texts([c]).join("")).join("")],
  );
};

describe("useState", () => {
  test("handler で積んだ更新は、次の描画でまとめて適用される", async () => {
    let setCount: SetState<number> = () => {};
    const render = vi.fn();
    const Counter = () => {
      const [count, set] = useState(0);
      setCount = set;
      render(count);
      return <TextDisplay>{count}</TextDisplay>;
    };
    const renderer = createRenderer();
    await renderer.render(<Counter />);

    setCount((c) => c + 1);
    setCount((c) => c + 1);
    setCount(10);
    setCount((c) => c * 2);
    const tree = await renderer.render(<Counter />);

    expect({ texts: texts(tree), renders: render.mock.calls }).toStrictEqual({
      texts: ["20"],
      renders: [[0], [20]],
    });
  });

  test("snapshot で保存した state を、別の Renderer で復元できる", async () => {
    let setCount: SetState<number> = () => {};
    const Counter = () => {
      const [count, set] = useState(() => 0);
      const [label] = useState("count");
      setCount = set;
      return (
        <TextDisplay>
          {label}: {count}
        </TextDisplay>
      );
    };
    const first = createRenderer();
    await first.render(<Counter />);
    setCount(5);
    await first.render(<Counter />);

    const snapshot = first.snapshot();
    const tree = await createRenderer({ state: snapshot }).render(<Counter />);

    expect({ snapshot, texts: texts(tree) }).toStrictEqual({
      // "count" は初期値のままなので保存しない
      snapshot: { "0": { "0": 5 } },
      texts: ["count: 5"],
    });
  });

  test("初期値と同じ値に戻した state は保存しない", async () => {
    let setItems: SetState<string[]> = () => {};
    const List = () => {
      const [items, set] = useState<string[]>([]);
      setItems = set;
      return <TextDisplay>{items.join(",") || "なし"}</TextDisplay>;
    };
    const renderer = createRenderer();
    await renderer.render(<List />);
    setItems(["a"]);
    await renderer.render(<List />);
    const changed = renderer.snapshot();

    setItems([]);
    await renderer.render(<List />);

    expect({ changed, reverted: renderer.snapshot() }).toStrictEqual({
      changed: { "0": { "0": ["a"] } },
      reverted: {},
    });
  });

  test("保存した値が null でも、初期値ではなく null を復元する", async () => {
    const Nullable = () => {
      const [value] = useState<string | null>("初期値");
      return <TextDisplay>{value ?? "null"}</TextDisplay>;
    };

    const tree = await renderToTree(<Nullable />, { state: { "0": { "0": null } } });

    expect(texts(tree)).toStrictEqual(["null"]);
  });

  test("開発時は、呼び出すたびに変わる初期値を警告する", async () => {
    const onWarning = vi.fn();
    let calls = 0;
    const Random = () => {
      const [value] = useState(() => {
        calls += 1;
        return calls;
      });
      return <TextDisplay>{value}</TextDisplay>;
    };

    await renderToTree(<Random />, { dev: true, onWarning });

    expect(onWarning.mock.calls).toStrictEqual([
      [
        "Random[0]: useState の初期値が呼び出すたびに変わります。初期値と同じ state は保存しないため、初期値は props から決まる値にしてください",
      ],
    ]);
  });

  test("アンマウントされたコンポーネントの state は捨て、再びマウントしたら初期値から始まる", async () => {
    let setCount: SetState<number> = () => {};
    const Counter = () => {
      const [count, set] = useState(0);
      setCount = set;
      return <TextDisplay>{count}</TextDisplay>;
    };
    const App = (props: { show: boolean }) => {
      return props.show ? <Counter /> : null;
    };
    const renderer = createRenderer({ state: { "0/0": { "0": 7 } } });
    await renderer.render(<App show />);
    setCount(8);
    await renderer.render(<App show />);

    await renderer.render(<App show={false} />);
    const snapshotWhileHidden = renderer.snapshot();
    const tree = await renderer.render(<App show />);

    expect({ snapshotWhileHidden, texts: texts(tree) }).toStrictEqual({
      snapshotWhileHidden: {},
      texts: ["0"],
    });
  });

  test("同じ位置でもコンポーネントが変わったら state を引き継がない", async () => {
    const A = () => {
      const [value] = useState("a");
      return <TextDisplay>{value}</TextDisplay>;
    };
    const B = () => {
      const [value] = useState("b");
      return <TextDisplay>{value}</TextDisplay>;
    };
    const renderer = createRenderer();
    await renderer.render(<A />);

    const tree = await renderer.render(<B />);

    expect(texts(tree)).toStrictEqual(["b"]);
  });

  test("render 中の setState は、収束するまで描画し直す", async () => {
    const render = vi.fn();
    const Clamp = (props: { max: number }) => {
      const [value, setValue] = useState(10);
      render(value);
      if (value > props.max) setValue(props.max);
      return <TextDisplay>{value}</TextDisplay>;
    };

    const tree = await renderToTree(<Clamp max={3} />);

    expect({ texts: texts(tree), renders: render.mock.calls }).toStrictEqual({
      texts: ["3"],
      renders: [[10], [3]],
    });
  });

  test("render 中に毎回違う値で setState すると、上限回数でエラーにする", async () => {
    const Loop = () => {
      const [value, setValue] = useState(0);
      setValue(value + 1);
      return <TextDisplay>{value}</TextDisplay>;
    };

    await expect(renderToTree(<Loop />, { maxRenderPasses: 3 })).rejects.toThrowError(
      "描画中の state 更新が 3 回描画し直しても収束しません",
    );
  });

  test("同じ値で setState しても描画し直さない", async () => {
    const render = vi.fn();
    const Same = () => {
      const [value, setValue] = useState(1);
      render();
      setValue(1);
      return <TextDisplay>{value}</TextDisplay>;
    };

    await renderToTree(<Same />);

    expect(render).toHaveBeenCalledTimes(1);
  });
});

describe("hook のルール", () => {
  test("await の後で hook を呼ぶとエラーにする", async () => {
    const Late = async (): Promise<DisactNode> => {
      await Promise.resolve();
      const [value] = useState(0);
      return <TextDisplay>{value}</TextDisplay>;
    };

    await expect(renderToTree(<Late />)).rejects.toThrowError(
      "useState はコンポーネントの中で、最初の await より前に呼んでください",
    );
  });

  test("コンポーネントの外で hook を呼ぶとエラーにする", () => {
    expect(() => useState(0)).toThrowError(
      "useState はコンポーネントの中で、最初の await より前に呼んでください",
    );
  });

  test("hook の数が描画ごとに変わるとエラーにする", async () => {
    const Conditional = (props: { extra: boolean }) => {
      const [a] = useState(0);
      if (props.extra) useState(1);
      return <TextDisplay>{a}</TextDisplay>;
    };
    const renderer = createRenderer();
    await renderer.render(<Conditional extra />);

    await expect(renderer.render(<Conditional extra={false} />)).rejects.toThrowError(
      "Conditional[0]: hook の数が前回の描画と変わりました（2 → 1）",
    );
  });

  test("hook の種類が描画ごとに変わるとエラーにする", async () => {
    const Swap = (props: { memo: boolean }) => {
      if (props.memo) useMemo(() => 0, []);
      else useState(0);
      return <TextDisplay>x</TextDisplay>;
    };
    const renderer = createRenderer();
    await renderer.render(<Swap memo />);

    await expect(renderer.render(<Swap memo={false} />)).rejects.toThrowError(
      "Swap[0]: hook の呼び出し順が前回の描画と変わりました（0 番目: memo → state）",
    );
  });
});

describe("useMemo", () => {
  test("deps が変わらない間は計算結果を使い回し、保存はしない", async () => {
    const compute = vi.fn((n: number) => n * 2);
    let setUnrelated: SetState<number> = () => {};
    const Memo = (props: { n: number }) => {
      const [, set] = useState(0);
      setUnrelated = set;
      const doubled = useMemo(() => compute(props.n), [props.n]);
      return <TextDisplay>{doubled}</TextDisplay>;
    };
    const renderer = createRenderer();
    await renderer.render(<Memo n={1} />);
    setUnrelated(1);
    await renderer.render(<Memo n={1} />);

    const tree = await renderer.render(<Memo n={2} />);

    expect({
      texts: texts(tree),
      calls: compute.mock.calls,
      snapshot: renderer.snapshot(),
    }).toStrictEqual({
      texts: ["4"],
      calls: [[1], [2]],
      snapshot: { "0": { "0": 1 } },
    });
  });
});

describe("Context", () => {
  const Theme = createContext("light");

  const Label = (): DisactNode => {
    return <TextDisplay>{useContext(Theme)}</TextDisplay>;
  };

  test("一番近い Provider の値を読み、無ければ既定値を読む", async () => {
    const tree = await renderToTree(
      <>
        <Label />
        <Theme.Provider value="dark">
          <Label />
          <Theme.Provider value="blue">
            <Label />
          </Theme.Provider>
        </Theme.Provider>
      </>,
    );

    expect(texts(tree)).toStrictEqual(["light", "dark", "blue"]);
  });

  test("async コンポーネントでも await より前なら読める", async () => {
    const AsyncLabel = async (): Promise<DisactNode> => {
      const theme = useContext(Theme);
      await Promise.resolve();
      return <TextDisplay>{theme}</TextDisplay>;
    };

    const tree = await renderToTree(
      <Theme.Provider value="dark">
        <AsyncLabel />
      </Theme.Provider>,
    );

    expect(texts(tree)).toStrictEqual(["dark"]);
  });
});

describe("async コンポーネント", () => {
  test("兄弟は並列に描画し、結果は書いた順に並べる", async () => {
    const events: string[] = [];
    const gates = { a: Promise.withResolvers<void>(), b: Promise.withResolvers<void>() };
    const Wait = async (props: { name: "a" | "b" }): Promise<DisactNode> => {
      events.push(`start ${props.name}`);
      await gates[props.name].promise;
      events.push(`end ${props.name}`);
      return <TextDisplay>{props.name}</TextDisplay>;
    };

    const rendering = renderToTree(
      <>
        <Wait name="a" />
        <Wait name="b" />
      </>,
    );
    await Promise.resolve();
    gates.b.resolve();
    await Promise.resolve();
    gates.a.resolve();
    const tree = await rendering;

    expect({ events, texts: texts(tree) }).toStrictEqual({
      events: ["start a", "start b", "end b", "end a"],
      texts: ["a", "b"],
    });
  });
});

describe("key", () => {
  test("兄弟の key が重複していたらエラーにする", async () => {
    await expect(
      renderToTree(
        <>
          {["a", "a"].map((key) => (
            <Button key={key}>{key}</Button>
          ))}
        </>,
      ),
    ).rejects.toThrowError("Fragment[0]: 兄弟の要素で key が重複しています: a");
  });

  test("開発時は、配列で描画する要素に key が無ければ警告する", async () => {
    const onWarning = vi.fn();

    await renderToTree(
      <>
        <TextDisplay>static</TextDisplay>
        {["a", "b"].map((label) => (
          <Button>{label}</Button>
        ))}
      </>,
      { dev: true, onWarning },
    );

    expect(onWarning.mock.calls).toStrictEqual([
      [
        "Fragment[0]: 配列で描画する要素には key を指定してください。key が無いと、要素の増減で別の要素の state や handler と取り違えるおそれがあります",
      ],
    ]);
  });

  test("JSX に直接並べて書いた子や、開発時でなければ警告しない", async () => {
    const onWarning = vi.fn();

    await renderToTree(
      <>
        <TextDisplay>a</TextDisplay>
        <TextDisplay>b</TextDisplay>
      </>,
      { dev: true, onWarning },
    );
    await renderToTree(
      <>
        {["a", "b"].map((label) => (
          <Button>{label}</Button>
        ))}
      </>,
      { onWarning },
    );

    expect(onWarning).not.toHaveBeenCalled();
  });
});
