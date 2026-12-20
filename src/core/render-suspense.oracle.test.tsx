/*
 * この oracle は、Suspense の中身が応答の締め切りに間に合わない間も、中身の state が失われず、
 * 最後の操作の表示に差し替わるという約束を受け持つ。約束は `renderView` でボタンを押した応答と、
 * 読み込みがすべて終わった後のメッセージで確かめる。受け持つコードは src/core/renderer.ts の
 * createRenderer（間に合わなかった中身の state の引き継ぎ、アンマウント、snapshot）と、
 * src/runtime/stream.ts（中身ができた後の差し替え）。
 *
 * ```tsx
 * <Suspense timeout={0}><Gate id={g}><Counter /></Gate></Suspense>
 * // Counter を押す → 再読み込みで Gate を止める      // → 応答は fallback
 * // 止めている間に fallback のボタンを押す → 読み込みが終わる // → Counter の state は押した後の値のまま
 * // 止めている間に Suspense ごと消して、また出す       // → Counter は初期値から
 * // 読み込みがすべて終わった後のメッセージ            // → 最後の操作の state で描いた中身
 * // fallback の中の state を変える → 読み込みが終わり、また遅れる // → fallback の state は初期値から
 * ```
 *
 * 中身の中の Counter は、Gate が開くまで一度も描画されない。では、中身が遅れた応答の後に保存した
 * custom_id に、Counter の state は入っているか。描画していないコンポーネントは state を持たないので、
 * 入っていなければ、次の操作で Counter は初期値に戻る。
 *
 * 動く部分は 3 つある。引き継ぎは、描画が終わっていない中身の位置にある保存済みの state を、
 * 次の保存にそのまま入れる。アンマウントは、描画が終わっていない中身の state を残し、Suspense ごと
 * 消えたものは捨てる。差し替えは、中身ができたら今の state を保存してメッセージを編集し、その間に
 * 別の操作で表示が変わっていたら編集をやめる。
 *
 * 中身の state は失われない：どの操作の並びでも、ボタンを探す描画と応答の描画のどちらで中身が
 * 遅れても、中身が表示されたときの各 Counter の state は最後に設定された値になり、Suspense ごと
 * 消えたものだけが初期値に戻る。fallback の中の state は、fallback が出ている間だけ続く（docs/design.md「応答の時点で描画が終わっていない中身の state は、
 * 保存済みの値を引き継ぐ」「描画の終わりのアンマウントでは、描画が終わっていない Suspense の中身に
 * ある state は残す」「後の描画が始まった古い描画の続きは、使い捨ての Fiber で描画して state を
 * 残さない」）。破れると、読み込みを挟んだだけで、利用者の入力が消える。
 *
 * 表示は最後の操作のもの：応答では、遅れた Suspense は fallback、間に合ったものは中身になり、読み込みが
 * すべて終わった後のメッセージは、最後の操作の state で描いた中身になる（docs/guide/05-suspense.md
 * 「間に合わなければ fallback で応答し、中身ができたら webhook でメッセージを編集して差し替えます」
 * 「古い描画の結果で新しい表示を上書きしないよう、差し替えをやめます」）。破れると、読み込み中に押した
 * 操作が、古い操作の差し替えで消える。
 *
 * model は history だけから、外の値、2 つの Counter の値、読み込みの世代と、各応答でどの Suspense が
 * 遅れているかを計算し、表示されるテキストを作る。history は操作の並びで、操作ごとに、ボタンを探す
 * 描画から中身を止めるか、再読み込みした中身を止めるか、止めている間に fallback か外のボタンを押すかを
 * 選ぶ。driver は読み込みを手で止め、応答の後に止めたものをすべて開いて、差し替えが終わるのを待つ。
 * 中身は `timeout={0}` で、止めていない中身は締め切りの前に必ず終わる。
 *
 * 確かめないこと：中身の描画が失敗した場合（ErrorBoundary と onError の流れ）と、storage: "store" の
 * view。読み込みが終わる順番は、外側と内側を同時に開く 1 通りだけを確かめる。
 */
import fc from "fast-check";
import { differs, type Observation, oracleProperty, pass, violation } from "@tanstack/oracles";
import { describe, vi } from "vite-plus/test";
import type { DisactNode } from "./element.ts";
import { ActionRow, Button, defineView, Suspense, TextDisplay, useState } from "../index.ts";
import { renderView } from "../testing/index.ts";

type Action = "inc-x" | "inc-a" | "inc-b" | "reload-outer" | "reload-inner" | "toggle";
/** 読み込みを止めている間に押すボタン */
type During = "none" | "fb" | "inc-x" | "inc-f";

interface Step {
  readonly action: Action;
  /** ボタンを探す描画から、今の中身の読み込みを止める */
  readonly holdCurrent: boolean;
  /** 再読み込みした中身の読み込みを止める */
  readonly newLate: boolean;
  readonly during: During;
}

interface History {
  readonly steps: readonly Step[];
}

// ---------------------------------------------------------------------------
// history の文法
// ---------------------------------------------------------------------------

const stepArb: fc.Arbitrary<Step> = fc.record({
  action: fc.constantFrom<Action>(
    "inc-x",
    "inc-a",
    "inc-b",
    "reload-outer",
    "reload-inner",
    "toggle",
  ),
  holdCurrent: fc.boolean(),
  newLate: fc.boolean(),
  during: fc.constantFrom<During>("none", "fb", "inc-x", "inc-f"),
});

const historyArb: fc.Arbitrary<History> = fc.record({
  steps: fc.array(stepArb, { maxLength: 5 }),
});

/** 世代ごとの値 */
interface World {
  readonly x: number;
  readonly a: number;
  readonly b: number;
  readonly gen: number;
  readonly igen: number;
  readonly show: boolean;
}

const INITIAL: World = { x: 0, a: 0, b: 0, gen: 0, igen: 0, show: true };

/** 操作の後の値。Suspense ごと消すと、中の Counter は初期値に戻る */
const apply = (w: World, action: Action | During): World => {
  switch (action) {
    case "inc-x":
      return { ...w, x: w.x + 1 };
    case "fb":
      return { ...w, x: w.x + 100 };
    case "inc-a":
      return { ...w, a: w.a + 1 };
    case "inc-b":
      return { ...w, b: w.b + 1 };
    case "reload-outer":
      return { ...w, gen: w.gen + 1 };
    case "reload-inner":
      return { ...w, igen: w.igen + 1 };
    case "toggle":
      return w.show ? { ...w, show: false, a: 0, b: 0 } : { ...w, show: true };
    case "inc-f":
    case "none":
      return w;
  }
};

/** 応答の描画で、外側と内側の中身が止まっているか */
const lateness = (before: World, after: World, step: Step) => ({
  outer: after.show && (after.gen !== before.gen ? step.newLate : step.holdCurrent),
  inner: after.show && (after.igen !== before.igen ? step.newLate : step.holdCurrent),
});

/**
 * 生成した操作を、その時点で押せる操作にする。
 * 中身のボタン（inc-a、inc-b）は、表示されていないときは出し入れに、ボタンを探す描画で中身が
 * 止まっていると見つかるまで待ち続けるので止めない。止めている間に押すボタンは、fallback が出ている
 * ときだけ fb を、何かが止まっているときだけ外のボタンを押す。
 */
const resolve = (h: History): History => {
  let w = INITIAL;
  const steps = h.steps.map((raw): Step => {
    const action: Action =
      !w.show && (raw.action === "inc-a" || raw.action === "inc-b") ? "toggle" : raw.action;
    const holdCurrent = raw.holdCurrent && action !== "inc-a" && action !== "inc-b";
    const next = apply(w, action);
    const late = lateness(w, next, { ...raw, action, holdCurrent });
    const during: During =
      (raw.during === "fb" || raw.during === "inc-f") && late.outer
        ? raw.during
        : raw.during !== "none" && (late.outer || late.inner)
          ? "inc-x"
          : "none";
    w = apply(next, during);
    return { action, holdCurrent, newLate: raw.newLate, during };
  });
  return { steps };
};

// ---------------------------------------------------------------------------
// model
// ---------------------------------------------------------------------------

/** メッセージに出るテキスト */
const textsOf = (
  w: World,
  late: { outer: boolean; inner: boolean },
  fallbackCount = 0,
): string[] => [
  `x=${w.x}`,
  ...(!w.show
    ? []
    : late.outer
      ? ["outer-loading", `f=${fallbackCount}`]
      : [`a=${w.a} o=${w.gen}`, late.inner ? "inner-loading" : `b=${w.b} i=${w.igen}`]),
];

interface Expected {
  readonly steps: readonly {
    /** 応答の後のテキスト */
    readonly response: readonly string[];
    /** 止めている間に押したボタンの後のテキスト */
    readonly during: readonly string[] | undefined;
    /** 読み込みがすべて終わった後のテキスト */
    readonly settled: readonly string[];
  }[];
  readonly initial: readonly string[];
}

/**
 * history から、各操作の後に表示されるテキストを計算する。
 * Counter の値は、Suspense ごと消すまで最後に設定された値のまま。止めている間に押したボタンは
 * 外の値だけを変え、中身は止まったまま。読み込みが終わった後は、最後の値で描いた中身が出る。
 */
const model = (plan: History): Expected => {
  let w = INITIAL;
  const none = { outer: false, inner: false };
  const steps = plan.steps.map((step) => {
    const next = apply(w, step.action);
    const late = lateness(w, next, step);
    const response = textsOf(next, late);
    const after = apply(next, step.during);
    w = after;
    return {
      response,
      // fallback の中の state は、fallback が出ている間だけ続く。読み込みが終わるたびに fallback は
      // 消えるので、どの応答でも初期値から始まる
      during:
        step.during === "none" ? undefined : textsOf(after, late, step.during === "inc-f" ? 1 : 0),
      settled: textsOf(after, none),
    };
  });
  return { steps, initial: textsOf(INITIAL, none) };
};

// ---------------------------------------------------------------------------
// driver
// ---------------------------------------------------------------------------

/** 読み込み。id ごとに 1 つの Promise を持ち、driver が開け閉めする */
const gates = new Map<string, PromiseWithResolvers<void>>();
const gateOf = (id: string): PromiseWithResolvers<void> => {
  const existing = gates.get(id);
  if (existing !== undefined) return existing;
  const created = Promise.withResolvers<void>();
  gates.set(id, created);
  return created;
};
const open = (id: string): void => gateOf(id).resolve();
const hold = (id: string): void => {
  gates.set(id, Promise.withResolvers<void>());
};

/** 読み込みが終わるまで子を描画しない。中の Counter は、開くまで一度も描画されない */
const Gate = async (props: { readonly id: string; readonly children?: DisactNode }) => {
  await gateOf(props.id).promise;
  return props.children;
};

const Counter = (props: { readonly name: string; readonly suffix: string }) => {
  const [value, setValue] = useState(0);
  return (
    <>
      <TextDisplay>{`${props.name}=${value} ${props.suffix}`}</TextDisplay>
      <ActionRow>
        <Button onClick={() => setValue((v) => v + 1)}>{`inc-${props.name}`}</Button>
      </ActionRow>
    </>
  );
};

/** fallback の中で state を持つコンポーネント。fallback が消えたら state も消える */
const FallbackCounter = () => {
  const [value, setValue] = useState(0);
  return (
    <>
      <TextDisplay>{`f=${value}`}</TextDisplay>
      <ActionRow>
        <Button onClick={() => setValue((v) => v + 1)}>inc-f</Button>
      </ActionRow>
    </>
  );
};

/**
 * 外側の締め切り。内側（0 ミリ秒）より後にし、内側だけが遅れたときは、外側の中身が内側の fallback を
 * 入れて締め切りに間に合うようにする。止めていない読み込みは、どちらの締め切りより前にも終わる
 */
const OUTER_TIMEOUT_MS = 30;

const Loading = defineView("rs", () => {
  const [x, setX] = useState(0);
  const [gen, setGen] = useState(0);
  const [igen, setIgen] = useState(0);
  const [show, setShow] = useState(true);
  return (
    <>
      <TextDisplay>{`x=${x}`}</TextDisplay>
      {show && (
        <Suspense
          timeout={OUTER_TIMEOUT_MS}
          fallback={
            <>
              <TextDisplay>outer-loading</TextDisplay>
              <FallbackCounter />
              <ActionRow>
                <Button onClick={() => setX((v) => v + 100)}>fb</Button>
              </ActionRow>
            </>
          }
        >
          <Gate id={`o${gen}`}>
            <Counter name="a" suffix={`o=${gen}`} />
            <Suspense timeout={0} fallback={<TextDisplay>inner-loading</TextDisplay>}>
              <Gate id={`i${igen}`}>
                <Counter name="b" suffix={`i=${igen}`} />
              </Gate>
            </Suspense>
          </Gate>
        </Suspense>
      )}
      <ActionRow>
        <Button onClick={() => setX((v) => v + 1)}>inc-x</Button>
        <Button onClick={() => setGen((g) => g + 1)}>reload-outer</Button>
        <Button onClick={() => setIgen((g) => g + 1)}>reload-inner</Button>
        <Button onClick={() => setShow((s) => !s)}>toggle</Button>
      </ActionRow>
    </>
  );
});

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const driver = async (
  plan: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  gates.clear();
  open("o0");
  open("i0");
  const errors: string[] = [];
  let result: Awaited<ReturnType<typeof renderView>>;
  try {
    result = await renderView(Loading, {}, { onError: (error) => errors.push(message(error)) });
  } catch (error) {
    observe("outcome", { step: 0, thrown: message(error), ephemerals: [], errors: [] });
    return;
  }
  const { screen, user, settle } = result;
  observe("texts", { step: 0, phase: "settled", texts: screen.texts() });
  let w = INITIAL;
  for (const [index, step] of plan.steps.entries()) {
    const next = apply(w, step.action);
    // 止める読み込みを決めてから押す。止めていない読み込みはすべて開いている
    if (step.holdCurrent) {
      hold(`o${w.gen}`);
      hold(`i${w.igen}`);
    }
    if (next.gen !== w.gen) (step.newLate ? hold : open)(`o${next.gen}`);
    if (next.igen !== w.igen) (step.newLate ? hold : open)(`i${next.igen}`);
    const ephemeralsBefore = screen.ephemerals().length;
    const errorsBefore = errors.length;
    let thrown: string | undefined;
    const click = async (label: string) => {
      try {
        await user.click(new RegExp(`^${label}$`));
      } catch (error) {
        thrown ??= message(error);
      }
    };
    await click(step.action);
    observe("texts", { step: index + 1, phase: "response", texts: screen.texts() });
    if (step.during !== "none") {
      await click(step.during);
      observe("texts", { step: index + 1, phase: "during", texts: screen.texts() });
    }
    // 止めた読み込みをすべて開き、差し替えが終わるのを待つ。差し替えをまとめる待ち時間は
    // 偽の時計で進め、壁時計に頼らない
    vi.useFakeTimers();
    try {
      for (const gate of gates.values()) gate.resolve();
      let done = false;
      void settle().then(() => {
        done = true;
      });
      for (let i = 0; i < 40 && !done; i++) await vi.advanceTimersByTimeAsync(250);
      if (!done) thrown ??= "差し替えが終わらない";
    } finally {
      vi.useRealTimers();
    }
    observe("texts", { step: index + 1, phase: "settled", texts: screen.texts() });
    observe("outcome", {
      step: index + 1,
      stuck: thrown === "差し替えが終わらない",
      thrown,
      ephemerals: screen.ephemerals().slice(ephemeralsBefore),
      errors: errors.slice(errorsBefore),
    });
    w = apply(next, step.during);
  }
};

// ---------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------

type TextsObservation = { step: number; phase: "response" | "during" | "settled"; texts: string[] };

const textsAt = (trace: readonly Observation[]): TextsObservation[] =>
  trace.filter((o) => o.checkpoint === "texts").map((o) => o.value as TextsObservation);

const owedTexts = (expected: Expected, o: TextsObservation): readonly string[] | undefined =>
  o.step === 0 ? expected.initial : expected.steps[o.step - 1]?.[o.phase];

/** テキストから、表示されている Counter の値だけを取り出す */
const counters = (texts: readonly string[]): string[] =>
  texts.filter((text) => /^[abf]=/.test(text)).map((text) => text.split(" ")[0] ?? "");

/** 中身の state は失われない */
const checkStates = (_plan: History, trace: readonly Observation[], expected: Expected) => {
  const law = "中身の state は失われない";
  for (const o of textsAt(trace)) {
    const owed = owedTexts(expected, o);
    if (owed === undefined) return violation("texts", "history にない表示がある", law);
    // 表示されている Counter の値だけを比べる（どの Suspense が遅れるかは、表示の法則で比べる）
    const shown = new Set(counters(o.texts).map((text) => text.split("=")[0]));
    const verdict = differs(
      "texts",
      law,
      counters(o.texts),
      counters(owed).filter((text) => shown.has(text.split("=")[0])),
      `操作 ${o.step} の ${o.phase} で表示された Counter の state`,
    );
    if (verdict !== undefined) return verdict;
  }
  return pass;
};

/** 表示は最後の操作のもの */
const checkDisplay = (_plan: History, trace: readonly Observation[], expected: Expected) => {
  const law = "表示は最後の操作のもの";
  for (const o of textsAt(trace)) {
    const owed = owedTexts(expected, o);
    if (owed === undefined) return violation("texts", "history にない表示がある", law);
    const verdict = differs("texts", law, o.texts, owed, `操作 ${o.step} の ${o.phase} の表示`);
    if (verdict !== undefined) return verdict;
  }
  for (const o of trace.filter((t) => t.checkpoint === "outcome")) {
    const value = o.value as {
      step: number;
      thrown?: string;
      ephemerals: unknown[];
      errors: string[];
    };
    const verdict = differs(
      "outcome",
      law,
      value,
      { ...value, thrown: undefined, ephemerals: [], errors: [] },
      `操作 ${value.step} の応答`,
    );
    if (verdict !== undefined) return verdict;
  }
  return pass;
};

/** history が通った状態 */
const reachedStates = (plan: History, trace: readonly Observation[], expected: Expected) => {
  const states = new Set<string>();
  const settledOk = (step: number) =>
    textsAt(trace).some(
      (o) =>
        o.step === step &&
        o.phase === "settled" &&
        canonical(o.texts) === canonical(expected.steps[step - 1]?.settled ?? []),
    );
  let w = INITIAL;
  for (const [index, step] of plan.steps.entries()) {
    const next = apply(w, step.action);
    const late = lateness(w, next, step);
    if (!settledOk(index + 1)) break;
    const changed = w.a !== 0 || w.b !== 0;
    if (late.outer && changed && next.show) states.add("変えた state の中身が遅れる");
    if (step.holdCurrent && (next.gen !== w.gen || next.igen !== w.igen)) {
      states.add("探す描画と応答の描画の両方で遅れる");
    }
    if (step.during !== "none") states.add("読み込み中に別の操作");
    if (step.during === "inc-f") states.add("fallback の中の state");
    if (step.action === "toggle" && step.holdCurrent && w.show && changed) {
      states.add("読み込み中に Suspense ごと消す");
    }
    if (!late.outer && late.inner && w.b !== 0) states.add("内側だけ遅れる");
    w = apply(next, step.during);
  }
  return [...states];
};

const canonical = (texts: readonly string[]): string => JSON.stringify(texts);

const suspenseHistories = {
  arbitrary: historyArb,
  runs: 15,
  fixedSeeds: [20261220],
  states: [
    "変えた state の中身が遅れる",
    "探す描画と応答の描画の両方で遅れる",
    "読み込み中に別の操作",
    "読み込み中に Suspense ごと消す",
    "内側だけ遅れる",
    "fallback の中の state",
  ],
  constructed: [
    {
      name: "変えた state の中身を遅らせて fallback を押す",
      enters: ["変えた state の中身が遅れる", "読み込み中に別の操作"],
      build: (h: History): History => ({
        ...h,
        steps: [
          { action: "inc-a", holdCurrent: false, newLate: false, during: "none" },
          { action: "inc-b", holdCurrent: false, newLate: false, during: "none" },
          { action: "reload-outer", holdCurrent: false, newLate: true, during: "fb" },
          { action: "inc-a", holdCurrent: false, newLate: false, during: "none" },
        ],
      }),
    },
    {
      name: "探す描画と応答の描画の両方で遅らせる",
      enters: ["変えた state の中身が遅れる", "探す描画と応答の描画の両方で遅れる"],
      build: (h: History): History => ({
        ...h,
        steps: [
          { action: "inc-b", holdCurrent: false, newLate: false, during: "none" },
          { action: "inc-a", holdCurrent: false, newLate: false, during: "none" },
          { action: "reload-outer", holdCurrent: true, newLate: true, during: "inc-x" },
          { action: "inc-b", holdCurrent: false, newLate: false, during: "none" },
        ],
      }),
    },
    {
      name: "読み込み中に Suspense ごと消してまた出す",
      enters: ["読み込み中に Suspense ごと消す"],
      build: (h: History): History => ({
        ...h,
        steps: [
          { action: "inc-a", holdCurrent: false, newLate: false, during: "none" },
          { action: "toggle", holdCurrent: true, newLate: false, during: "none" },
          { action: "toggle", holdCurrent: true, newLate: false, during: "none" },
          { action: "inc-a", holdCurrent: false, newLate: false, during: "none" },
        ],
      }),
    },
    {
      name: "fallback の中の state を変えてから、もう一度遅らせる",
      enters: ["fallback の中の state", "読み込み中に別の操作"],
      build: (h: History): History => ({
        ...h,
        steps: [
          { action: "reload-outer", holdCurrent: false, newLate: true, during: "inc-f" },
          { action: "reload-outer", holdCurrent: false, newLate: true, during: "inc-f" },
        ],
      }),
    },
    {
      name: "内側だけ遅らせる",
      enters: ["内側だけ遅れる", "読み込み中に別の操作"],
      build: (h: History): History => ({
        ...h,
        steps: [
          { action: "inc-b", holdCurrent: false, newLate: false, during: "none" },
          { action: "reload-inner", holdCurrent: false, newLate: true, during: "inc-x" },
          { action: "inc-b", holdCurrent: false, newLate: false, during: "none" },
        ],
      }),
    },
  ],
};

describe("Suspense の中身が遅れる間の state", () => {
  oracleProperty({
    id: "render-suspense-state",
    law: {
      statement:
        "どの操作の並びでも、ボタンを探す描画と応答の描画のどちらで中身が遅れても、中身が表示されたときの各コンポーネントの state は最後に設定された値になり、Suspense ごと消えたものだけが初期値に戻る。fallback の中の state は、fallback が出ている間だけ続く。",
      authority:
        "docs/design.md「応答の時点で描画が終わっていない中身の state は、保存済みの値を引き継ぐ」「描画の終わりのアンマウントでは、描画が終わっていない Suspense の中身にある state は残す」「後の描画が始まった古い描画の続きは、使い捨ての Fiber で描画して state を残さない」「子は `$content`、fallback は `$fallback` という別の位置として描画し」",
      limits:
        '中身の描画が失敗する場合と storage: "store" の view は確かめない。読み込みは外側と内側を同時に開く。操作は 5 つまで。',
    },
    histories: suspenseHistories,
    resolve,
    model,
    driver,
    reached: reachedStates,
    check: checkStates,
    owns: ["src/core/renderer.ts#createRenderer"],
    calibrations: [
      {
        name: "遅れた中身の state が初期値に戻る",
        law: "中身の state は失われない",
        history: { constructed: "変えた state の中身を遅らせて fallback を押す" },
        corrupt: (trace) =>
          trace.map((o) => {
            const value = o.value as TextsObservation;
            return o.checkpoint === "texts" && value.step === 3 && value.phase === "settled"
              ? {
                  ...o,
                  value: { ...value, texts: value.texts.map((t) => t.replace(/^a=\d+/, "a=0")) },
                }
              : o;
          }),
      },
    ],
  });

  oracleProperty({
    id: "render-suspense-display",
    law: {
      statement:
        "応答では、遅れた Suspense は fallback、間に合ったものは中身になり、読み込みがすべて終わった後のメッセージは、最後の操作の state で描いた中身になる。どの操作も期限切れやエラーにならない。",
      authority:
        "docs/guide/05-suspense.md「間に合わなければ fallback で応答し、中身ができたら webhook でメッセージを編集して差し替えます」「古い描画の結果で新しい表示を上書きしないよう、差し替えをやめます」",
      limits:
        '中身の描画が失敗する場合と storage: "store" の view は確かめない。読み込みは外側と内側を同時に開く。操作は 5 つまで。',
    },
    histories: suspenseHistories,
    resolve,
    model,
    driver,
    reached: reachedStates,
    check: checkDisplay,
    owns: ["src/core/renderer.ts#createRenderer", "src/runtime/stream.ts"],
    calibrations: [
      {
        name: "読み込み中の操作が古い差し替えで消える",
        law: "表示は最後の操作のもの",
        history: { constructed: "変えた state の中身を遅らせて fallback を押す" },
        corrupt: (trace) =>
          trace.map((o) => {
            const value = o.value as TextsObservation;
            return o.checkpoint === "texts" && value.step === 3 && value.phase === "settled"
              ? { ...o, value: { ...value, texts: ["x=0", ...value.texts.slice(1)] } }
              : o;
          }),
      },
      {
        name: "遅れた中身を fallback にしない",
        law: "表示は最後の操作のもの",
        history: { constructed: "内側だけ遅らせる" },
        corrupt: (trace) =>
          trace.map((o) => {
            const value = o.value as TextsObservation;
            return o.checkpoint === "texts" && value.step === 2 && value.phase === "response"
              ? { ...o, value: { ...value, texts: ["x=0", "a=0 o=0", "b=1 i=1"] } }
              : o;
          }),
      },
    ],
  });
});
