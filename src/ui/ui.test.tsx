import { type APIStringSelectComponent, ComponentType } from "discord-api-types/v10";
import { describe, expect, test, vi } from "vite-plus/test";
import { ActionRow, TextDisplay, useState } from "../index.ts";
import { createDisact } from "../runtime/app.ts";
import { defineView } from "../runtime/view.ts";
import { createTestSession, type TestSession } from "../testing/index.ts";
import { ConfirmButton } from "./confirm-button.tsx";
import { AsyncPagedSelect, PagedMultiSelect, PagedSelect } from "./paged-select.tsx";

interface Fruit {
  readonly id: string;
  readonly name: string;
}

const FRUITS: readonly Fruit[] = Array.from({ length: 30 }, (_, i) => ({
  id: `f${i}`,
  name: `果物${i}`,
}));

/**
 * 表示中のセレクトメニューの placeholder と選択肢の value を取り出す。
 */
const selectState = (session: TestSession) => {
  const json = JSON.stringify(session.message.components);
  return {
    placeholder: /"placeholder":"([^"]*)"/.exec(json)?.[1],
    values: [...json.matchAll(/"value":"(f\d+)"/g)].map((m) => m[1]),
  };
};

describe("PagedSelect", () => {
  const Picker = defineView("picker", () => {
    const [selected, setSelected] = useState<string | null>(null);
    return (
      <>
        <TextDisplay>選択: {selected ?? "なし"}</TextDisplay>
        <PagedSelect
          items={FRUITS}
          pageSize={10}
          placeholder="果物"
          getValue={(fruit) => fruit.id}
          getLabel={(fruit) => fruit.name}
          value={selected === null ? [] : [selected]}
          onSelect={([fruit]) => setSelected(fruit?.id ?? null)}
        />
      </>
    );
  });

  test("ページ送りのボタンで表示する選択肢を切り替える", async () => {
    const app = createDisact({ views: [Picker] });
    const session = await createTestSession(app, Picker, {});
    const first = selectState(session);

    await session.click("▶");
    await session.click("▶");
    const last = selectState(session);
    await session.click("◀");

    expect({ first, last, back: selectState(session) }).toStrictEqual({
      first: { placeholder: "果物（1/3）", values: FRUITS.slice(0, 10).map((f) => f.id) },
      last: { placeholder: "果物（3/3）", values: FRUITS.slice(20, 30).map((f) => f.id) },
      back: { placeholder: "果物（2/3）", values: FRUITS.slice(10, 20).map((f) => f.id) },
    });
  });

  test("選んだ値から元の項目を渡し、選択状態をページをまたいで保つ", async () => {
    const app = createDisact({ views: [Picker] });
    const session = await createTestSession(app, Picker, {});

    await session.click("▶");
    await session.select(["f12"]);

    expect({
      texts: session.texts(),
      defaults: [
        ...JSON.stringify(session.message.components).matchAll(/"value":"(f\d+)","default":true/g),
      ].map((m) => m[1]),
    }).toStrictEqual({ texts: ["選択: f12"], defaults: ["f12"] });
  });

  test("1 ページに収まる場合はページ送りのボタンを出さない", async () => {
    const Small = defineView("small", () => (
      <PagedSelect items={FRUITS.slice(0, 3)} getValue={(f) => f.id} getLabel={(f) => f.name} />
    ));
    const app = createDisact({ views: [Small] });
    const session = await createTestSession(app, Small, {});

    expect(session.message.components.map((c) => c.type)).toStrictEqual([1]);
  });
});

describe("PagedMultiSelect", () => {
  /**
   * 表示中のセレクトメニューの設定と、選択状態の選択肢の value を取り出す。
   */
  const multiState = (session: TestSession) => {
    const select = session.message.components
      .flatMap((row) => (row.type === ComponentType.ActionRow ? row.components : []))
      .find(
        (component): component is APIStringSelectComponent =>
          component.type === ComponentType.StringSelect,
      );
    if (select === undefined) throw new Error("StringSelect が見つかりません");
    return {
      placeholder: select.placeholder,
      maxValues: select.max_values,
      disabled: select.disabled === true,
      defaults: select.options.filter((o) => o.default === true).map((o) => o.value),
    };
  };

  const createPicker = (maxValues?: number) =>
    defineView("multi", () => {
      const [selected, setSelected] = useState<string[]>([]);
      return (
        <>
          <TextDisplay>選択: {selected.join(",")}</TextDisplay>
          <PagedMultiSelect
            items={FRUITS}
            pageSize={10}
            placeholder="果物"
            maxValues={maxValues}
            getValue={(fruit) => fruit.id}
            getLabel={(fruit) => fruit.name}
            value={selected}
            onChange={(values) => setSelected([...values])}
          />
        </>
      );
    });

  test("ほかのページの選択を残したまま、表示中のページの選択だけを置き換える", async () => {
    const Picker = createPicker();
    const app = createDisact({ views: [Picker] });
    const session = await createTestSession(app, Picker, {});

    await session.select(["f1", "f3"]);
    await session.click("▶");
    await session.select(["f12"]);
    const secondPage = multiState(session);
    await session.click("◀");
    await session.select(["f3", "f5"]);

    expect({ secondPage, texts: session.texts(), first: multiState(session) }).toStrictEqual({
      secondPage: {
        placeholder: "果物（2/3・3 件選択中）",
        maxValues: 10,
        disabled: false,
        defaults: ["f12"],
      },
      texts: ["選択: f3,f12,f5"],
      first: {
        placeholder: "果物（1/3・3 件選択中）",
        maxValues: 10,
        disabled: false,
        defaults: ["f3", "f5"],
      },
    });
  });

  test("表示中のページの選択をすべて外せる", async () => {
    const Picker = createPicker();
    const app = createDisact({ views: [Picker] });
    const session = await createTestSession(app, Picker, {});

    await session.select(["f1"]);
    await session.select([]);

    expect({
      texts: session.texts(),
      min: JSON.stringify(session.message.components),
    }).toMatchObject({
      texts: ["選択: "],
      min: expect.stringContaining('"min_values":0'),
    });
  });

  test("maxValues からほかのページの選択数を引いた数だけ、表示中のページで選べる", async () => {
    const Picker = createPicker(3);
    const app = createDisact({ views: [Picker] });
    const session = await createTestSession(app, Picker, {});

    await session.select(["f1"]);
    await session.click("▶");
    const partial = multiState(session);
    await session.select(["f10", "f11"]);
    await session.click("▶");
    const full = multiState(session);

    expect({ partial, full }).toStrictEqual({
      partial: {
        placeholder: "果物（2/3・1 件選択中）",
        maxValues: 2,
        disabled: false,
        defaults: [],
      },
      full: { placeholder: "果物（3/3・3 件選択中）", maxValues: 1, disabled: true, defaults: [] },
    });
  });

  test("解除のボタンで、すべてのページの選択を外す", async () => {
    const Picker = createPicker();
    const app = createDisact({ views: [Picker] });
    const session = await createTestSession(app, Picker, {});
    const initialDisabled = JSON.stringify(session.message.components).includes(
      '"label":"選択を解除（0）","disabled":true',
    );

    await session.select(["f1"]);
    await session.click("▶");
    await session.select(["f12"]);
    await session.click("選択を解除（2）");

    expect({ initialDisabled, texts: session.texts(), state: multiState(session) }).toStrictEqual({
      initialDisabled: true,
      texts: ["選択: "],
      state: { placeholder: "果物（2/3）", maxValues: 10, disabled: false, defaults: [] },
    });
  });
});

describe("AsyncPagedSelect", () => {
  test("表示するページだけを取得する", async () => {
    const loadPage = vi.fn(async (page: number) => ({
      items: FRUITS.slice(page * 25, (page + 1) * 25),
      hasNext: (page + 1) * 25 < FRUITS.length,
    }));
    const Remote = defineView("remote", () => (
      <AsyncPagedSelect loadPage={loadPage} getValue={(f) => f.id} getLabel={(f) => f.name} />
    ));
    const app = createDisact({ views: [Remote] });
    const session = await createTestSession(app, Remote, {});

    await session.click("▶");

    expect({
      state: selectState(session),
      pages: [...new Set(loadPage.mock.calls.map(([page]) => page))],
    }).toStrictEqual({
      state: { placeholder: "2", values: FRUITS.slice(25).map((f) => f.id) },
      pages: [0, 1],
    });
  });
});

describe("ConfirmButton", () => {
  test("1 回目で確認に切り替わり、確認したら onConfirm を実行する", async () => {
    const onConfirm = vi.fn();
    const Danger = defineView("danger", () => (
      <ActionRow>
        <ConfirmButton onConfirm={onConfirm}>削除</ConfirmButton>
      </ActionRow>
    ));
    const app = createDisact({ views: [Danger] });
    const session = await createTestSession(app, Danger, {});

    await session.click("削除");
    const confirming = JSON.stringify(session.message.components).includes("本当に実行する");
    await session.click("やめる");
    const canceled = onConfirm.mock.calls.length;
    await session.click("削除");
    await session.click("本当に実行する");

    expect({
      confirming,
      canceled,
      confirmed: onConfirm.mock.calls.length,
      label: JSON.stringify(session.message.components).includes('"label":"削除"'),
    }).toStrictEqual({ confirming: true, canceled: 0, confirmed: 1, label: true });
  });
});
