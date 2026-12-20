/*
 * この oracle は、state と handler がツリーの中の要素（親の中の key か添字と、コンポーネントの型）に
 * ついていくという約束を受け持つ。約束は `renderView` でボタンを押した後に各コンポーネントが見る
 * state と、メッセージの custom_id、押した操作の応答で確かめる。受け持つコードは
 * src/core/renderer.ts の createRenderer（位置の決め方、アンマウント、snapshot と復元）と checkKeys。
 *
 * ```tsx
 * items.map((i) => <Row key={i.id} />) // 並べ替え・削除・追加の後 → 各 Row の state は同じ id の Row のもの
 * {show && <Item />}<After />           // show を切り替える → After の state は変わらない
 * <Row key="a" /> のボタンを押す         // → a の handler だけが動き、custom_id はメッセージの中ですべて違う
 * <Button onClick={() => {}} /> を押す   // → 届くメッセージは押す前と同じ
 * [<Item key={1} />, <Item key="1" />]  // → key の重複エラー
 * ```
 *
 * state は位置で保存するので、位置の文字列が 2 つの要素で同じになれば、その 2 つは state と custom_id を
 * 共有する。key が `1` と `"1"` の兄弟、`"a"` の中の `key="c"` の子と、`key="a/k:c"` の兄弟は、
 * どちらも同じ位置になりうる。どちらも別の要素として書いたものなので、別の位置になるか、
 * 重複のエラーになるかのどちらかでなければならない。
 *
 * 動く部分は 3 つある。位置（path）は、親の位置に、key があれば key、無ければ添字を足したもの。
 * 配列は入れ子の位置になり、条件付き描画で消えた要素も添字を残す。アンマウントは、描画で使われ
 * なかった位置の state を捨てる（保存済みの値も、以後は復元に使わない）。保存（snapshot）と復元は、
 * 位置ごとの state を custom_id に入れて次の interaction で読み戻す。
 *
 * state は要素につく：key 付きの子の並べ替え・追加・削除、条件付きの兄弟の出し入れ、同じ位置での型の
 * 切り替えをどう並べても、各コンポーネントの state は、そのコンポーネントが続けて表示されていた間に
 * 最後に設定された値になり、一度消えたものや同じ位置で型が変わったものは初期値から始まる
 * （docs/guide/01-components.md「`key` があれば位置に `key` を使うので、要素が増減しても同じ要素の
 * handler が見つかります」、docs/design.md「path には index ではなく key を使い」、
 * src/core/renderer.ts「条件付き描画で要素が消えても兄弟の位置がずれないようにする」「一度アンマウント
 * された位置のものは消す」「同じ位置でもコンポーネントが変わったら、state は引き継がない」）。
 * 破れると、利用者には別の行の値や、消したはずの値が見える。
 *
 * handler は要素につく：どの操作も期限切れやエラーにならず、どのメッセージでも custom_id はすべて違う
 * （同じ箇所と、Discord の Component Reference「custom_id は 1 つのメッセージの中で一意」）。
 * 破れると、Discord がメッセージを拒否するか、押したボタンと別の handler が動く。
 *
 * 描画は決定的：どの操作の並びの後でも、state を変えないボタンを押すと、届くメッセージ（custom_id を
 * 含む）は押す前と同じになる（docs/design.md「描画が props/state から決定的に決まるので、再描画すれば
 * 同じ handler が得られる」）。押すと、custom_id から読み戻した props と state で描画し直すので、保存と
 * 読み戻しを挟んでも同じ描画になることを確かめる。破れると、何も変えない操作でメッセージが変わる。
 *
 * key の重複：兄弟の key が重複していれば描画は key の重複のエラーになり、重複していなければエラーに
 * ならない（docs/guide/01-components.md「同じ `key` の重複は常にエラーです」）。
 *
 * model は history だけから、各操作の後に表示されている要素と、その state を計算する。history は
 * 最初の key の並びと操作の並びで、操作は増やす、逆順、先頭を末尾へ、追加、削除、条件付きの兄弟の
 * 出し入れ、型の切り替え、何も変えない操作。key には `/` や `k:` を含むもの、数の key、空文字、`__proto__` を入れ、
 * 重なりうる組（`"a"` と `"a/k:c"`）を必ず通る。driver は描画のたびに各コンポーネントの名前（props から
 * 決まる）と state を写し取り、押した後の応答と、メッセージとその custom_id を記録する。決定性だけは
 * model の値ではなく、何も変えない操作の前後のメッセージどうしを比べる。
 *
 * 決めたこと：Decision by elecdeer (GitHub elecdeer), 2026-12-20: key は文字列にして比べる。
 * `1` と `"1"` は同じ key として重複のエラーにし、`/` を含む key も別の要素の位置と重ならない。
 *
 * 確かめないこと：Suspense の中身が間に合わなかった間の state と、ErrorBoundary で失敗した子の state
 * （どちらも同じ関数にあるが、締め切りと例外の流れを受け持つ別の oracle に任せる）。handler の識別子は
 * 位置の 30 ビットのハッシュなので、別の位置が偶然同じ識別子になる場合は確かめない。
 */
import fc from "fast-check";
import { differs, type Observation, oracleProperty, pass, violation } from "@tanstack/oracles";
import { describe } from "vite-plus/test";
import { ActionRow, Button, defineView, TextDisplay, useState } from "../index.ts";
import { renderView } from "../testing/index.ts";

type Key = string | number;

/** 生成するときの操作。どの key を使うかは pick で選び、resolve で今の並びに合わせる */
type RawStep =
  | {
      readonly kind: "inc";
      readonly target: "row" | "cell" | "cond" | "after" | "slot";
      readonly pick: number;
    }
  | { readonly kind: "reverse" | "rotate" | "toggle" | "flip" | "noop" }
  | { readonly kind: "add"; readonly key: Key }
  | { readonly kind: "remove"; readonly pick: number };

interface History {
  readonly keys: readonly Key[];
  readonly steps: readonly RawStep[];
}

/** resolve した後の操作。押すボタンの名前か、key で表す */
type Step =
  | { readonly kind: "inc"; readonly name: string }
  | { readonly kind: "reverse" | "rotate" | "toggle" | "flip" | "noop" }
  | { readonly kind: "add" | "remove"; readonly key: Key };

interface Plan {
  readonly keys: readonly Key[];
  readonly steps: readonly Step[];
}

const MAX_ROWS = 3;

// ---------------------------------------------------------------------------
// history の文法
// ---------------------------------------------------------------------------

// 位置の区切り（"/"）と key の印（"k:"）を含む key、数の key、整数の形の文字列、空文字を混ぜる。
// "a" の行の中の子は "k:a/k:c" の位置にあるので、"a/k:c" はそれと重なりうる
const keyArb: fc.Arbitrary<Key> = fc.constantFrom<Key>(
  "a",
  "b",
  "0",
  "01",
  1,
  2,
  "",
  "/",
  "a/k:c",
  "k:a",
  "__proto__",
);

const stepArb: fc.Arbitrary<RawStep> = fc.oneof(
  fc.record({
    kind: fc.constant("inc" as const),
    target: fc.constantFrom(
      "row" as const,
      "cell" as const,
      "cond" as const,
      "after" as const,
      "slot" as const,
    ),
    pick: fc.nat({ max: 3 }),
  }),
  fc.record({
    kind: fc.constantFrom(
      "reverse" as const,
      "rotate" as const,
      "toggle" as const,
      "flip" as const,
      "noop" as const,
    ),
  }),
  fc.record({ kind: fc.constant("add" as const), key: keyArb }),
  fc.record({ kind: fc.constant("remove" as const), pick: fc.nat({ max: 3 }) }),
);

// 最初の並びの key は、文字列にして重ならないものにする（重なる並びは key の重複の法則で確かめる）
const historyArb: fc.Arbitrary<History> = fc.record({
  keys: fc.uniqueArray(keyArb, { maxLength: MAX_ROWS, selector: (key) => String(key) }),
  steps: fc.array(stepArb, { maxLength: 8 }),
});

/** 要素の名前。数の key と文字列の key を区別する */
const rowName = (key: Key): string => `row:${typeof key}:${key}`;
const cellName = (key: Key): string => `cell:${typeof key}:${key}`;

/**
 * 生成した操作を、その時点の並びで押せる操作にする。
 * 行が無いときの行の操作は後ろの兄弟を増やす操作に、表示されていない兄弟を増やす操作は出し入れに、
 * すでにある key の追加と、行が満杯のときの追加はその key の削除にする。
 * 畳むのは resolve で行い、文法は畳む前の値を作る（shrink しても history が正しいまま残る）
 */
const resolve = (h: History): Plan => {
  let keys = [...h.keys];
  let show = true;
  let flip = false;
  const steps = h.steps.map((raw): Step => {
    let step: Step;
    switch (raw.kind) {
      case "inc": {
        const key = keys[raw.pick % Math.max(keys.length, 1)];
        if ((raw.target === "row" || raw.target === "cell") && key !== undefined) {
          step = { kind: "inc", name: raw.target === "row" ? rowName(key) : cellName(key) };
        } else if (raw.target === "cond" && !show) {
          step = { kind: "toggle" };
        } else if (raw.target === "slot") {
          step = { kind: "inc", name: flip ? "slotB" : "slotA" };
        } else {
          step = { kind: "inc", name: raw.target === "cond" ? "cond" : "after" };
        }
        break;
      }
      case "add": {
        const present = keys.find((key) => String(key) === String(raw.key));
        step =
          present !== undefined
            ? { kind: "remove", key: present }
            : keys.length >= MAX_ROWS
              ? { kind: "remove", key: keys[0] as Key }
              : { kind: "add", key: raw.key };
        break;
      }
      case "remove": {
        const key = keys[raw.pick % Math.max(keys.length, 1)];
        step = key === undefined ? { kind: "toggle" } : { kind: "remove", key };
        break;
      }
      default:
        step = { kind: raw.kind };
    }
    if (step.kind === "add") keys = [...keys, step.key];
    if (step.kind === "remove") keys = keys.filter((key) => key !== step.key);
    if (step.kind === "reverse") keys = [...keys].reverse();
    if (step.kind === "rotate") keys = [...keys.slice(1), ...keys.slice(0, 1)];
    if (step.kind === "toggle") show = !show;
    if (step.kind === "flip") flip = !flip;
    return step;
  });
  return { keys: h.keys, steps };
};

// ---------------------------------------------------------------------------
// model
// ---------------------------------------------------------------------------

/** 初期値。型の切り替えで state が混ざれば見えるよう、slotB だけ違う値にする */
const SLOT_B_INITIAL = 100;

interface Expected {
  /** 描画ごと（最初の描画と、各操作の後）に表示されている要素の名前と state */
  readonly renders: readonly Readonly<Record<string, number>>[];
}

/**
 * history から、各描画で表示されている要素と state を計算する。
 * 表示され続けている要素は state を保ち、表示されなくなった要素は state を失う。
 * 新しく表示された要素は初期値から始まる。押したボタンは、そのボタンの要素の state だけを 1 増やす。
 */
const model = (plan: Plan): Expected => {
  let keys = [...plan.keys];
  let show = true;
  let flip = false;
  let values = new Map<string, number>();
  const renders: Record<string, number>[] = [];
  /** 今の並びで表示される要素の名前と初期値 */
  const mounted = (): [string, number][] => [
    ...(show ? [["cond", 0] as [string, number]] : []),
    ["after", 0],
    flip ? ["slotB", SLOT_B_INITIAL] : ["slotA", 0],
    ...keys.flatMap((key): [string, number][] => [
      [rowName(key), 0],
      [cellName(key), 0],
    ]),
  ];
  const settle = (): void => {
    values = new Map(mounted().map(([name, initial]) => [name, values.get(name) ?? initial]));
    renders.push(Object.fromEntries(values));
  };
  settle();
  for (const step of plan.steps) {
    if (step.kind === "inc") values.set(step.name, (values.get(step.name) ?? 0) + 1);
    if (step.kind === "add") keys = [...keys, step.key];
    if (step.kind === "remove") keys = keys.filter((key) => key !== step.key);
    if (step.kind === "reverse") keys = [...keys].reverse();
    if (step.kind === "rotate") keys = [...keys.slice(1), ...keys.slice(0, 1)];
    if (step.kind === "toggle") show = !show;
    if (step.kind === "flip") flip = !flip;
    settle();
  }
  return { renders };
};

// ---------------------------------------------------------------------------
// driver
// ---------------------------------------------------------------------------

/** 次のクリックで追加・削除する key。driver がクリックの直前に入れる */
let pendingKey: Key = "";
/** 直近の描画で各コンポーネントが見た state。view が描画のたびに作り直す */
let seen: Map<string, number[]> | undefined;

const record = (name: string, value: number): void => {
  if (seen === undefined) return;
  seen.set(name, [...(seen.get(name) ?? []), value]);
};

/** 1 つの state と、それを 1 増やすボタンを持つコンポーネント */
const Counter = (props: { readonly name: string; readonly initial: number }) => {
  const [value, setValue] = useState(props.initial);
  record(props.name, value);
  return (
    <ActionRow>
      <Button onClick={() => setValue((v) => v + 1)}>{`inc:${props.name}`}</Button>
    </ActionRow>
  );
};

/** slotA と型だけが違うコンポーネント。同じ位置での型の切り替えに使う */
const OtherCounter = (props: { readonly name: string; readonly initial: number }) => {
  const [value, setValue] = useState(props.initial);
  record(props.name, value);
  return (
    <ActionRow>
      <Button onClick={() => setValue((v) => v + 1)}>{`inc:${props.name}`}</Button>
    </ActionRow>
  );
};

/** 行。自分の state と、key="c" の子を持つ。子は親の位置の下の "k:c" にある */
const Row = (props: { readonly id: Key }) => {
  const [value, setValue] = useState(0);
  record(rowName(props.id), value);
  return [
    <ActionRow key="r">
      <Button onClick={() => setValue((v) => v + 1)}>{`inc:${rowName(props.id)}`}</Button>
    </ActionRow>,
    <Counter key="c" name={cellName(props.id)} initial={0} />,
  ];
};

const Identity = defineView("ri", (props: { readonly keys: readonly Key[] }) => {
  seen = new Map();
  const [keys, setKeys] = useState<Key[]>([...props.keys]);
  const [show, setShow] = useState(true);
  const [flip, setFlip] = useState(false);
  return (
    <>
      <TextDisplay>ri</TextDisplay>
      <ActionRow>
        <Button onClick={() => setKeys((k) => [...k].reverse())}>reverse</Button>
        <Button onClick={() => setKeys((k) => [...k.slice(1), ...k.slice(0, 1)])}>rotate</Button>
        <Button onClick={() => setKeys((k) => [...k, pendingKey])}>add</Button>
        <Button onClick={() => setKeys((k) => k.filter((key) => key !== pendingKey))}>
          remove
        </Button>
      </ActionRow>
      <ActionRow>
        <Button onClick={() => setShow((s) => !s)}>toggle</Button>
        <Button onClick={() => setFlip((f) => !f)}>flip</Button>
        {/* state を変えないボタン。押すと保存した props と state から描画し直すだけになる */}
        <Button onClick={() => {}}>noop</Button>
      </ActionRow>
      {show && <Counter name="cond" initial={0} />}
      <Counter name="after" initial={0} />
      {flip ? (
        <OtherCounter name="slotB" initial={SLOT_B_INITIAL} />
      ) : (
        <Counter name="slotA" initial={0} />
      )}
      {keys.map((key) => (
        <Row key={key} id={key} />
      ))}
    </>
  );
});

/** メッセージの JSON から custom_id をすべて集める */
const collectCustomIds = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(collectCustomIds);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) =>
    key === "custom_id" && typeof item === "string" ? [item] : collectCustomIds(item),
  );
};

/** 直近の描画で見た state。同じ名前で 2 回描画された要素は、値を並べて残す */
const lastSeen = (): Record<string, number[]> => Object.fromEntries(seen ?? new Map());

const buttonOf = (step: Step): string => (step.kind === "inc" ? `inc:${step.name}` : step.kind);

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const driver = async (
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const errors: string[] = [];
  seen = undefined;
  let result: Awaited<ReturnType<typeof renderView>>;
  try {
    result = await renderView(
      Identity,
      { keys: plan.keys },
      { onError: (error) => errors.push(message(error)) },
    );
  } catch (error) {
    observe("outcome", { step: 0, kind: "threw", message: message(error) });
    return;
  }
  const { screen, user } = result;
  observe("outcome", { step: 0, kind: "ok" });
  observe("render", { step: 0, states: lastSeen() });
  observe("ids", { step: 0, ids: collectCustomIds(screen.message) });
  observe("message", { step: 0, message: structuredClone(screen.message) });
  for (const [index, step] of plan.steps.entries()) {
    const ephemeralsBefore = screen.ephemerals().length;
    const errorsBefore = errors.length;
    if (step.kind === "add" || step.kind === "remove") pendingKey = step.key;
    seen = undefined;
    let thrown: string | undefined;
    try {
      // ラベルは部分一致で探されるので、"inc:row:string:" が "inc:row:string:a" に当たらないよう全体で一致させる
      await user.click(
        new RegExp(`^${buttonOf(step).replaceAll(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}$`),
      );
    } catch (error) {
      thrown = message(error);
    }
    const ephemerals = screen.ephemerals().slice(ephemeralsBefore);
    const newErrors = errors.slice(errorsBefore);
    const kind =
      thrown !== undefined
        ? "threw"
        : newErrors.length > 0
          ? "error"
          : ephemerals.length > 0
            ? "ephemeral"
            : "ok";
    observe("outcome", { step: index + 1, kind, thrown, ephemerals, errors: newErrors });
    // 操作が失敗した後は、メッセージが前の状態のまま残る。その先は約束がないので止める
    if (kind !== "ok") return;
    observe("render", { step: index + 1, states: lastSeen() });
    observe("ids", { step: index + 1, ids: collectCustomIds(screen.message) });
    observe("message", { step: index + 1, message: structuredClone(screen.message) });
  }
};

// ---------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------

const valuesAt = (trace: readonly Observation[], checkpoint: string) =>
  trace.filter((o) => o.checkpoint === checkpoint).map((o) => o.value as { step: number });

/** state は要素につく */
const checkStates = (_plan: Plan, trace: readonly Observation[], expected: Expected) => {
  const law = "state は要素につく";
  const renders = valuesAt(trace, "render") as {
    step: number;
    states: Record<string, number[]>;
  }[];
  for (const render of renders) {
    const owed = expected.renders[render.step];
    if (owed === undefined) return violation("render", "history にない描画がある", law);
    // 各要素は 1 回だけ描画され、その state は model の値になる
    const verdict = differs(
      "render",
      law,
      render.states,
      Object.fromEntries(Object.entries(owed).map(([name, value]) => [name, [value]])),
      `操作 ${render.step} の後に表示されている要素と state`,
    );
    if (verdict !== undefined) return verdict;
  }
  return pass;
};

/** handler は要素につく */
const checkHandlers = (plan: Plan, trace: readonly Observation[], _expected: Expected) => {
  const law = "handler は要素につく";
  const outcomes = valuesAt(trace, "outcome") as { step: number; kind: string }[];
  for (const outcome of outcomes) {
    const verdict = differs(
      "outcome",
      law,
      outcome,
      { ...outcome, kind: "ok" },
      `操作 ${outcome.step} の応答`,
    );
    if (verdict !== undefined) return verdict;
  }
  if (outcomes.at(-1)?.step !== plan.steps.length) {
    return violation("outcome", "最後の操作まで進んでいない", law);
  }
  const all = valuesAt(trace, "ids") as { step: number; ids: string[] }[];
  for (const { step, ids } of all) {
    const duplicated = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (duplicated.length > 0) {
      return violation("ids", `操作 ${step} の後のメッセージに同じ custom_id がある`, law, {
        actual: duplicated,
        expected: "すべて違う custom_id",
      });
    }
  }
  return pass;
};

/**
 * 描画は決定的。何も変えない操作の後のメッセージを、その前のメッセージと比べる。
 * どちらも production の値だが、model の言う「state は変わらない」の下で、同じ props と state から
 * 描画し直した結果どうしを比べる関係の法則なので、model の値を経由しない
 */
const checkDeterminism = (plan: Plan, trace: readonly Observation[], _expected: Expected) => {
  const law = "描画は決定的";
  const messages = new Map(
    (valuesAt(trace, "message") as { step: number; message: unknown }[]).map((m) => [
      m.step,
      m.message,
    ]),
  );
  for (const [index, step] of plan.steps.entries()) {
    if (step.kind !== "noop") continue;
    const before = messages.get(index);
    const after = messages.get(index + 1);
    if (before === undefined || after === undefined) continue;
    const verdict = differs(
      "message",
      law,
      after,
      before,
      `操作 ${index + 1}（何も変えないボタン）の後のメッセージ`,
    );
    if (verdict !== undefined) return verdict;
  }
  return pass;
};

/** history が通った状態 */
const reachedStates = (plan: Plan, trace: readonly Observation[]): string[] => {
  const outcomes = valuesAt(trace, "outcome") as { step: number; kind: string }[];
  const ok = (index: number) => outcomes.some((o) => o.step === index + 1 && o.kind === "ok");
  const states = new Set<string>();
  const incremented = new Set<string>();
  const removed = new Set<string>();
  let reordered = false;
  let toggled = false;
  for (const [index, step] of plan.steps.entries()) {
    if (!ok(index)) break;
    if (step.kind === "inc") {
      if (step.name.startsWith("row:") && incremented.has(step.name) && reordered) {
        states.add("並べ替えた後に押す");
      }
      if (step.name === "after" && toggled) states.add("条件付きの兄弟を出し入れ");
      incremented.add(step.name);
    }
    if (step.kind === "reverse" || step.kind === "rotate") reordered = true;
    if (step.kind === "toggle") toggled = true;
    if (step.kind === "remove" && incremented.has(rowName(step.key))) removed.add(String(step.key));
    if (step.kind === "add" && removed.has(String(step.key))) states.add("消してから戻す");
    if (step.kind === "noop" && incremented.size > 0) states.add("何も変えない操作");
    if (step.kind === "flip" && (incremented.has("slotA") || incremented.has("slotB"))) {
      states.add("型の切り替え");
    }
  }
  const everKeys = [...plan.keys, ...plan.steps.flatMap((s) => (s.kind === "add" ? [s.key] : []))];
  if (
    everKeys.some((key) => String(key).includes("/")) &&
    plan.steps.some((s, i) => ok(i) && s.kind === "inc" && /^(row|cell):/.test(s.name))
  ) {
    states.add("/ を含む key");
  }
  if (everKeys.some((key) => typeof key === "number") && plan.steps.some((_s, i) => ok(i))) {
    states.add("数の key");
  }
  return [...states];
};

// ---------------------------------------------------------------------------
// state と handler
// ---------------------------------------------------------------------------

const identityHistories = {
  arbitrary: historyArb,
  runs: 40,
  fixedSeeds: [20261220],
  states: [
    "並べ替えた後に押す",
    "消してから戻す",
    "条件付きの兄弟を出し入れ",
    "型の切り替え",
    "/ を含む key",
    "数の key",
    "何も変えない操作",
  ],
  constructed: [
    {
      name: "押した行を並べ替えてもう一度押す",
      enters: ["並べ替えた後に押す"],
      build: (h: History): History => ({
        ...h,
        keys: ["a", "b", "01"],
        steps: [
          { kind: "inc", target: "row", pick: 1 },
          { kind: "reverse" },
          { kind: "inc", target: "row", pick: 1 },
          { kind: "rotate" },
          { kind: "inc", target: "cell", pick: 0 },
        ],
      }),
    },
    {
      name: "押した行を消してから戻す",
      enters: ["消してから戻す"],
      build: (h: History): History => ({
        ...h,
        keys: ["a", "b"],
        steps: [
          { kind: "inc", target: "row", pick: 0 },
          { kind: "inc", target: "cell", pick: 0 },
          { kind: "remove", pick: 0 },
          { kind: "add", key: "a" },
          { kind: "inc", target: "row", pick: 0 },
        ],
      }),
    },
    {
      name: "条件付きの兄弟を消して後ろの兄弟を押す",
      enters: ["条件付きの兄弟を出し入れ"],
      build: (h: History): History => ({
        ...h,
        keys: [],
        steps: [
          { kind: "inc", target: "cond", pick: 0 },
          { kind: "inc", target: "after", pick: 0 },
          { kind: "toggle" },
          { kind: "inc", target: "after", pick: 0 },
          { kind: "toggle" },
          { kind: "inc", target: "after", pick: 0 },
        ],
      }),
    },
    {
      name: "同じ位置で型を切り替える",
      enters: ["型の切り替え"],
      build: (h: History): History => ({
        ...h,
        keys: [],
        steps: [
          { kind: "inc", target: "slot", pick: 0 },
          { kind: "flip" },
          { kind: "inc", target: "slot", pick: 0 },
          { kind: "flip" },
          { kind: "inc", target: "slot", pick: 0 },
        ],
      }),
    },
    {
      name: "子の位置と重なりうる / を含む key",
      enters: ["/ を含む key"],
      build: (h: History): History => ({
        ...h,
        keys: ["a", "a/k:c"],
        steps: [
          { kind: "inc", target: "cell", pick: 0 },
          { kind: "inc", target: "row", pick: 1 },
          { kind: "inc", target: "row", pick: 1 },
        ],
      }),
    },
    {
      name: "数の key の行を押す",
      enters: ["数の key"],
      build: (h: History): History => ({
        ...h,
        keys: [1, "b"],
        steps: [
          { kind: "inc", target: "row", pick: 0 },
          { kind: "reverse" },
          { kind: "inc", target: "cell", pick: 1 },
        ],
      }),
    },
    {
      name: "state を変えた後に何も変えないボタンを押す",
      enters: ["何も変えない操作"],
      build: (h: History): History => ({
        ...h,
        keys: ["a", "b"],
        steps: [
          { kind: "inc", target: "row", pick: 1 },
          { kind: "inc", target: "cell", pick: 0 },
          { kind: "reverse" },
          { kind: "toggle" },
          { kind: "noop" },
          { kind: "noop" },
        ],
      }),
    },
  ],
};

describe("state と handler は要素につく", () => {
  oracleProperty({
    id: "render-identity-deterministic",
    law: {
      statement:
        "どの操作の並びの後でも、state を変えないボタンを押すと、届くメッセージ（custom_id を含む）は押す前と同じになる。",
      authority:
        "docs/design.md「描画が props/state から決定的に決まるので、再描画すれば同じ handler が得られる」「interaction が来るたびに、保存した props/state からツリーを描画し直す」",
      limits:
        "コンポーネントが時刻や乱数を読まない view だけを確かめる（docs/guide/02-state.md の初期値の制約の外は約束がない）。行は 3 つまで。",
    },
    histories: identityHistories,
    resolve,
    model,
    driver,
    reached: reachedStates,
    check: checkDeterminism,
    owns: ["src/core/renderer.ts#createRenderer"],
    calibrations: [
      {
        name: "描画し直すと custom_id が変わる",
        law: "描画は決定的",
        history: { constructed: "state を変えた後に何も変えないボタンを押す" },
        corrupt: (trace) =>
          trace.map((o) => {
            const value = o.value as { step: number; message: unknown };
            return o.checkpoint === "message" && value.step === 5
              ? { ...o, value: { ...value, message: { changed: true } } }
              : o;
          }),
      },
    ],
  });

  oracleProperty({
    id: "render-identity-state",
    law: {
      statement:
        "key 付きの子の並べ替え・追加・削除、条件付きの兄弟の出し入れ、同じ位置での型の切り替えをどう並べても、各コンポーネントの state は、そのコンポーネントが続けて表示されていた間に最後に設定された値になる。一度消えたものと、同じ位置で型が変わったものは初期値から始まる。",
      authority:
        "docs/guide/01-components.md「`key` があれば位置に `key` を使うので、要素が増減しても同じ要素の handler が見つかります」; docs/design.md「path には index ではなく key を使い」; src/core/renderer.ts「条件付き描画で要素が消えても兄弟の位置がずれないようにする」「一度アンマウントされた位置のものは消す」「同じ位置でもコンポーネントが変わったら、state は引き継がない」; Decision by elecdeer (GitHub elecdeer), 2026-12-20: key は文字列にして比べ、/ を含む key も別の要素の位置と重ならない",
      limits:
        "Suspense の中身が間に合わなかった間の state と、ErrorBoundary で失敗した子の state は確かめない。行は 3 つまで。",
    },
    histories: identityHistories,
    resolve,
    model,
    driver,
    reached: reachedStates,
    check: checkStates,
    owns: ["src/core/renderer.ts#createRenderer"],
    calibrations: [
      {
        name: "並べ替えで state が別の行に移る",
        law: "state は要素につく",
        history: { constructed: "押した行を並べ替えてもう一度押す" },
        corrupt: (trace) =>
          trace.map((o) => {
            const value = o.value as { step: number; states: Record<string, number[]> };
            return o.checkpoint === "render" && value.step === 2
              ? {
                  ...o,
                  value: {
                    ...value,
                    states: { ...value.states, "row:string:a": [1], "row:string:b": [0] },
                  },
                }
              : o;
          }),
      },
      {
        name: "消して戻した行が前の state を持つ",
        law: "state は要素につく",
        history: { constructed: "押した行を消してから戻す" },
        corrupt: (trace) =>
          trace.map((o) => {
            const value = o.value as { step: number; states: Record<string, number[]> };
            return o.checkpoint === "render" && value.step === 4
              ? { ...o, value: { ...value, states: { ...value.states, "row:string:a": [1] } } }
              : o;
          }),
      },
    ],
  });

  oracleProperty({
    id: "render-identity-handler",
    law: {
      statement:
        "key 付きの子の並べ替え・追加・削除、条件付きの兄弟の出し入れ、同じ位置での型の切り替えをどう並べても、どの操作も期限切れやエラーにならず、どのメッセージでも custom_id はすべて違う。",
      authority:
        "docs/guide/01-components.md「`key` があれば位置に `key` を使うので、要素が増減しても同じ要素の handler が見つかります」; Discord Component Reference「custom_id は 1 つのメッセージの中で一意」; Decision by elecdeer (GitHub elecdeer), 2026-12-20: key は文字列にして比べ、/ を含む key も別の要素の位置と重ならない",
      limits:
        "handler の識別子は位置の 30 ビットのハッシュなので、別の位置が偶然同じ識別子になる場合は確かめない。行は 3 つまで。",
    },
    histories: identityHistories,
    resolve,
    model,
    driver,
    reached: reachedStates,
    check: checkHandlers,
    owns: ["src/core/renderer.ts#createRenderer"],
    calibrations: [
      {
        name: "同じ custom_id が 2 つある",
        law: "handler は要素につく",
        history: { constructed: "数の key の行を押す" },
        corrupt: (trace) =>
          trace.map((o) => {
            const value = o.value as { step: number; ids: string[] };
            return o.checkpoint === "ids"
              ? { ...o, value: { ...value, ids: [...value.ids, ...value.ids.slice(0, 1)] } }
              : o;
          }),
      },
      {
        name: "押した操作が期限切れになる",
        law: "handler は要素につく",
        history: { constructed: "同じ位置で型を切り替える" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "outcome" && (o.value as { step: number }).step === 2
              ? { ...o, value: { step: 2, kind: "ephemeral" } }
              : o,
          ),
      },
    ],
  });
});

// ---------------------------------------------------------------------------
// key の重複
// ---------------------------------------------------------------------------

interface KeysHistory {
  readonly keys: readonly Key[];
}

// 文字列にすると同じになる組（1 と "1"）を混ぜる
const siblingKeyArb: fc.Arbitrary<Key> = fc.constantFrom<Key>("a", "1", 1, "01", 2, "", "a/b");

const Siblings = defineView("rk", (props: { readonly keys: readonly Key[] }) => (
  <>
    <TextDisplay>rk</TextDisplay>
    {props.keys.map((key) => (
      <Counter key={key} name={`${typeof key}:${key}`} initial={0} />
    ))}
  </>
));

const DUPLICATE = "key が重複しています";

describe("key の重複", () => {
  oracleProperty({
    id: "render-duplicate-key",
    law: {
      statement:
        "兄弟の key が重複していれば描画は key の重複のエラーになり、重複していなければエラーにならない。key は文字列にして比べる。",
      authority:
        'docs/guide/01-components.md「同じ `key` の重複は常にエラーです」; Decision by elecdeer (GitHub elecdeer), 2026-12-20: key は文字列にして比べ、1 と "1" は同じ key',
      limits: "兄弟は 4 つまで。",
    },
    histories: {
      arbitrary: fc.record({ keys: fc.array(siblingKeyArb, { maxLength: 4 }) }),
      runs: 100,
      fixedSeeds: [20261220],
      states: ["重複", "型だけが違う key", "重複なし"],
      constructed: [
        {
          name: "同じ文字列の key",
          enters: ["重複"],
          build: (h: KeysHistory): KeysHistory => ({ ...h, keys: ["a", "1", "a"] }),
        },
        {
          name: "数と文字列で同じ key",
          enters: ["重複", "型だけが違う key"],
          build: (h: KeysHistory): KeysHistory => ({ ...h, keys: [1, "1"] }),
        },
        {
          name: "重複しない key",
          enters: ["重複なし"],
          build: (h: KeysHistory): KeysHistory => ({ ...h, keys: [1, "01", "a/b"] }),
        },
      ],
    },
    model: (plan) => ({
      duplicate: new Set(plan.keys.map((key) => String(key))).size !== plan.keys.length,
    }),
    reached: (plan) => {
      const strings = plan.keys.map((key) => String(key));
      const duplicate = new Set(strings).size !== strings.length;
      const typed = plan.keys.some((a, i) =>
        plan.keys.some((b, j) => i !== j && a !== b && String(a) === String(b)),
      );
      return [...(duplicate ? ["重複"] : ["重複なし"]), ...(typed ? ["型だけが違う key"] : [])];
    },
    driver: async (plan, observe) => {
      try {
        await renderView(Siblings, { keys: plan.keys });
        observe("result", { threw: false });
      } catch (error) {
        observe("result", { threw: true, duplicate: message(error).includes(DUPLICATE) });
      }
    },
    check: (_plan, trace, expected) => {
      const law = "key の重複";
      const result = trace.find((o) => o.checkpoint === "result")?.value as
        | { threw: boolean; duplicate?: boolean }
        | undefined;
      if (result === undefined) return violation("result", "結果が記録されていない", law);
      return (
        differs(
          "result",
          law,
          result,
          expected.duplicate ? { threw: true, duplicate: true } : { threw: false },
          expected.duplicate ? "key の重複のエラーにならない" : "重複していないのに例外を投げた",
        ) ?? pass
      );
    },
    owns: ["src/core/renderer.ts#checkKeys"],
    calibrations: [
      {
        name: "重複を見逃す",
        law: "key の重複",
        history: { constructed: "同じ文字列の key" },
        corrupt: (trace) =>
          trace.map((o) => (o.checkpoint === "result" ? { ...o, value: { threw: false } } : o)),
      },
      {
        name: "重複していないのにエラーにする",
        law: "key の重複",
        history: { constructed: "重複しない key" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "result" ? { ...o, value: { threw: true, duplicate: true } } : o,
          ),
      },
    ],
  });
});
