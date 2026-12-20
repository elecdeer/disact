/*
 * この oracle は、storage: "inline" の view が props と state を custom_id に保存し、
 * 次の interaction でそれを読み戻して描画し直すという約束を受け持つ。約束は `renderView` で
 * ボタンを押した後に view が見る props と state、メッセージに出た custom_id、`decodeCustomId` の
 * 戻り値で確かめる。受け持つコードは src/runtime/custom-id.ts の encodeCustomId と decodeCustomId
 * （そこから呼ぶ pack と base32768 を含む）と、src/core/json.ts#jsonEqual。
 *
 * ```tsx
 * await renderView(View, { init: { filter: undefined }, … }); await user.click("set-1") // setS(v)
 * // → view が見る props は { init: {}, … }、state は v を JSON として保存した値
 * // → 初期値と同じ値に戻した state は custom_id に入らない
 * // → 出てくる custom_id はどれも 100 文字以内で、decodeCustomId で同じ props と state が読める
 * decodeCustomId("d3i:rt:0一一壊れた文字列") // → 例外を投げない
 * decodeCustomId("hello") // → undefined
 * ```
 *
 * `{ filter: undefined }` は型（JsonCompatible）の上では JSON として保存できる値で、JSON にすれば
 * `{}` になる。では、custom_id を通した後の view は何を見るか。CBOR は undefined を書けるので、
 * 書き出しで落とさなければ読み戻しで拒まれ、ボタンが「期限切れ」になる。
 *
 * 動く部分は 3 つある。保存（snapshot）は、初期値と違う state だけを位置とフックの番号で拾う。
 * 詰め物（pack と CBOR と base32768）は、その snapshot を 1 文字 15 ビットの文字列にする。
 * 読み戻し（decode）は、その文字列から snapshot を作り直し、形が違えば undefined を返す。
 *
 * 保存と読み戻し：JSON として保存できるどんな props と、どんな setState の並びでも、各操作の後に
 * view が見る props と state は、その値を JSON として保存した値と等しい（README「custom_id（または
 * 外部のストア）に保存した props と state からメッセージを描画し直して」、docs/guide/02-state.md
 * 「state は interaction をまたいで保存され」「JSON として保存できる値」、src/core/json.ts
 * 「undefined のプロパティは JSON 化で消えるだけなので許す」）。値が undefined のプロパティは
 * 無いものとして扱う。破れると、利用者には「期限切れ」か、別の値の state が見える。
 *
 * 100 文字：描画に成功したどの view でも、出てくる custom_id はすべて 100 コードポイント以内で、
 * decodeCustomId で同じ view 名、バージョン、props と、初期値と違う state の値が読める
 * （docs/guide/02-state.md「custom_id は 100 文字までです」「初期値と同じ値の state を保存しません」、
 * docs/design.md「Discord は custom_id の 100 文字の上限をコードポイントで数え」）。
 *
 * 読み取り：どんな文字列を渡しても decodeCustomId は例外を投げず、`d3i:` か `d3r:` で始まらなければ
 * undefined を返す（src/runtime/custom-id.ts の JSDoc「disact が作ったものでなければ undefined を
 * 返す」と、そこに書かれた形式 `d3<i|r>:<view>:<version><handler><data>`）。
 *
 * model は history だけから、各操作の後の props と state を「JSON として保存した値」として計算する。
 * history は props（init、extra、子の key の並び）と、どのボタンでどの値を setState するかの並びで、
 * 値が undefined のプロパティ、初期値に戻す操作、整数の形の key（"0" と "01"）を作った history を
 * 必ず通る。driver は view の描画のたびに props と state を写し取り、押した後の応答の種類と、
 * メッセージのすべての custom_id とその decodeCustomId の結果を記録する。check は操作ごとに比べる。
 * custom_id に収まるかは model が大きさの上限から判定し、上限が 100 文字を超えうる操作だけは
 * 「収まらない」エラーも認める。
 *
 * 決めたこと：Decision by elecdeer (GitHub elecdeer), 2026-12-14: オブジェクトのキーの順番は保存しない。
 * 比べるときはキーの順番を見ない。
 *
 * 確かめないこと：`-0` が `0` になるか（JSON にすれば 0 になるが、決まっていないので両方を認める）。
 * サロゲートの片割れを含む文字列（UTF-8 にできないので、生成しない）。初期値と違う state を拾う
 * renderer の snapshot は、Suspense などのルールと同じ関数にあるので、この oracle では受け持たない
 * （振る舞いは 100 文字のルールで確かめる）。storage: "store" の view と、
 * コマンドから開いた modal の custom_id。収まるかの判定そのものの境界は、大きさの上限が 100 文字を
 * 超える操作で両方を認めるので、ちょうど 100 文字の前後は 100 文字のルールでだけ確かめる。
 */
import fc from "fast-check";
import { differs, type Observation, oracleProperty, pass, violation } from "@tanstack/oracles";
import { describe } from "vite-plus/test";
import type { JsonValue } from "../core/json.ts";
import { ActionRow, Button, defineView, TextDisplay, useState } from "../index.ts";
import { decodeCustomId, renderView } from "../testing/index.ts";

/** history で使う JSON の値。オブジェクトの値には undefined を許す（型の JsonCompatible と同じ） */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json | undefined };

/** 1 回のクリック：どのボタン（state の場所）で、どの値を setState するか */
interface Step {
  readonly slot: number;
  readonly value: Json;
}

interface History {
  /** ルートの 1 つ目の state の初期値になる props の値 */
  readonly init: Json;
  /** state には使わない props の値 */
  readonly extra: Json;
  /** 子のコンポーネントの key。子 1 つにつき state が 1 つある */
  readonly keys: readonly string[];
  readonly steps: readonly Step[];
}

const VIEW_NAME = "rt";
const VIEW_VERSION = "0";
const MAX_CUSTOM_ID = 100;

// ---------------------------------------------------------------------------
// history の文法
// ---------------------------------------------------------------------------

// 文字列は binary の単位で作る。サロゲートの片割れは UTF-8 にできないので、確かめない範囲として除く
const stringArb = fc.string({ unit: "binary", maxLength: 4 });
const keyArb = fc.constantFrom("a", "b", "k", "0", "1", "01", "__proto__", "constructor");
// JSON の数値は有限の double。-0 と、2^53 を超える整数も入る
const numberArb = fc.oneof(fc.integer(), fc.double({ noNaN: true, noDefaultInfinity: true }));

const { json: jsonArb }: { json: fc.Arbitrary<Json> } = fc.letrec<{ json: Json; leaf: Json }>(
  (tie) => ({
    leaf: fc.oneof(fc.constant(null), fc.boolean(), numberArb, stringArb),
    json: fc.oneof(
      { depthSize: "small", maxDepth: 2 },
      tie("leaf"),
      fc.array(tie("json"), { maxLength: 2 }),
      // 値が undefined のプロパティも作る（JsonCompatible が許す形）
      fc.dictionary(keyArb, fc.option(tie("json"), { nil: undefined, freq: 4 }), {
        maxKeys: 2,
        noNullPrototype: true,
      }),
    ),
  }),
);

// 子の key。位置を "/" で区切るので、"/" を含む key と、整数の形の key も入れる
const childKeyArb: fc.Arbitrary<string> = fc.constantFrom("0", "01", "7", "x", "a/b", "キー");

const historyArb: fc.Arbitrary<History> = fc.record({
  init: jsonArb,
  extra: jsonArb,
  keys: fc.uniqueArray(childKeyArb, { maxLength: 3 }),
  steps: fc.array(fc.record({ slot: fc.nat({ max: 4 }), value: jsonArb }), { maxLength: 5 }),
});

/**
 * ボタンは state の数（2 + 子の数）だけあるので、範囲外の slot はその中に畳む。
 * 畳むのは resolve で行い、文法は畳む前の値を作る（shrink しても history が正しいまま残る）
 */
const resolve = (h: History): History => ({
  ...h,
  steps: h.steps.map((s) => ({ ...s, slot: s.slot % (2 + h.keys.length) })),
});

// ---------------------------------------------------------------------------
// model
// ---------------------------------------------------------------------------

/**
 * JSON として保存した値：値が undefined のプロパティを落とし、-0 を 0 にする。
 * キーの順番は比べるときに見ないので、そのまま残す。
 */
const stored = (value: Json | undefined): Json | undefined => {
  if (value === undefined || value === null || typeof value !== "object") {
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) return value.map((item) => stored(item) ?? null);
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      item === undefined ? [] : [[key, stored(item)]],
    ),
  );
};

/** キーの順番を見ずに比べるための、キーを並べた JSON 文字列 */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/**
 * CBOR にした大きさの上限（バイト）。どの項目も頭は 9 バイト以内、文字列はその後に UTF-8 が続く。
 */
const cborBound = (value: Json | undefined): number => {
  if (value === undefined || value === null || typeof value === "boolean") return 1;
  if (typeof value === "number") return 9;
  if (typeof value === "string") return 9 + utf8Length(value);
  if (Array.isArray(value))
    return 9 + value.reduce<number>((sum, item) => sum + cborBound(item), 0);
  return (
    9 +
    Object.entries(value).reduce<number>(
      (sum, [key, item]) => sum + 9 + utf8Length(key) + cborBound(item),
      0,
    )
  );
};

// 保存する state 1 つあたりの、位置とフックの番号の上限。位置は view の中の段（多くて 4 段）と
// 子の key でできていて、どの段も頭 9 バイトと 8 バイト以内の名前に収まるとみなす
const SLOT_OVERHEAD = 9 + 4 * (9 + 8) + 9;

interface Expected {
  /** 描画ごと（最初の描画と、各クリックの後）の props と state */
  readonly renders: readonly {
    readonly props: Json | undefined;
    readonly states: readonly (Json | undefined)[];
    /** 初期値と違う state の値（custom_id に入るもの） */
    readonly saved: readonly string[];
    /** custom_id の長さの上限が 100 文字以内か */
    readonly surelyFits: boolean;
  }[];
}

/**
 * history から、各描画で view が見る props と state を計算する。
 * props と state は「JSON として保存した値」で、各クリックは押したボタンの state だけを変える。
 */
const model = (plan: History): Expected => {
  const props = stored({ init: plan.init, extra: plan.extra, keys: [...plan.keys] });
  const initials: (Json | undefined)[] = [stored(plan.init), null, ...plan.keys.map(() => null)];
  let states = [...initials];
  const renders: Expected["renders"][number][] = [];
  const snapshot = (): Expected["renders"][number] => {
    const savedSlots = states.flatMap((value, slot) =>
      canonical(value) === canonical(initials[slot]) ? [] : [slot],
    );
    const bytes =
      9 +
      cborBound(props) +
      savedSlots.reduce(
        (sum, slot) =>
          sum + SLOT_OVERHEAD + utf8Length(plan.keys[slot - 2] ?? "") + cborBound(states[slot]),
        0,
      );
    const idBound =
      4 + VIEW_NAME.length + 1 + VIEW_VERSION.length + 2 + Math.ceil((bytes * 8) / 15);
    return {
      props,
      states: [...states],
      saved: savedSlots.map((slot) => canonical(states[slot])).sort(),
      surelyFits: idBound <= MAX_CUSTOM_ID,
    };
  };
  renders.push(snapshot());
  for (const step of plan.steps) {
    states = states.map((value, slot) => (slot === step.slot ? stored(step.value) : value));
    renders.push(snapshot());
  }
  return { renders };
};

// ---------------------------------------------------------------------------
// driver
// ---------------------------------------------------------------------------

/**
 * history の値を、view と useState に渡す型にする。
 * Json は値が undefined のプロパティを含み、型の JsonCompatible もそれを許すが、再帰する型を
 * RequireJson で検査すると TypeScript の展開の深さを超えるため、JsonValue として渡す
 */
const asJsonValue = (value: Json): JsonValue => value as JsonValue;

/** 次のクリックで setState する値。driver がクリックの直前に入れる */
let pending: JsonValue = null;
/** 直近の描画で view が見た props と state。view が描画のたびに写し取る */
let seen: { props: unknown; states: unknown[] } | undefined;

/** 描画のたびに値を写し取る。production と driver の値が同じオブジェクトを共有しないようにする */
const record = (slot: number, value: unknown): void => {
  if (seen !== undefined) seen.states[slot] = structuredClone(value);
};

/** 子のコンポーネント。state を 1 つ持ち、自分のボタンでそれを変える */
const Child = (props: { readonly slot: number }) => {
  const [value, setValue] = useState<JsonValue>(null);
  record(props.slot, value);
  return <Button onClick={() => setValue(pending)}>{`set-${props.slot}`}</Button>;
};

const RoundTrip = defineView(
  VIEW_NAME,
  (props: {
    readonly init: JsonValue;
    readonly extra: JsonValue;
    readonly keys: readonly string[];
  }) => {
    seen = { props: structuredClone(props), states: [] };
    const [a, setA] = useState<JsonValue>(props.init);
    const [b, setB] = useState<JsonValue>(null);
    record(0, a);
    record(1, b);
    return (
      <>
        <TextDisplay>rt</TextDisplay>
        <ActionRow>
          <Button onClick={() => setA(pending)}>set-0</Button>
          <Button onClick={() => setB(pending)}>set-1</Button>
          {props.keys.map((key, i) => (
            <Child key={key} slot={2 + i} />
          ))}
        </ActionRow>
      </>
    );
  },
);

/** 直近の描画で view が見た値。描画されていなければ空 */
const lastSeen = (): { props: unknown; states: unknown[] } => seen ?? { props: null, states: [] };

/** メッセージの JSON から custom_id をすべて集める */
const collectCustomIds = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(collectCustomIds);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) =>
    key === "custom_id" && typeof item === "string" ? [item] : collectCustomIds(item),
  );
};

/** custom_id を、長さと decodeCustomId で読めた中身として記録する */
const describeIds = (message: unknown) =>
  collectCustomIds(message).map((id) => {
    const data = decodeCustomId(id);
    return {
      length: Array.from(id).length,
      decoded:
        data === undefined
          ? null
          : {
              view: data.view,
              version: data.version,
              props: data.payload.kind === "inline" ? data.payload.snapshot.props : null,
              saved:
                data.payload.kind === "inline"
                  ? Object.values(data.payload.snapshot.state).flatMap((states) =>
                      Object.values(states),
                    )
                  : null,
            },
    };
  });

const TOO_BIG = "custom_id に収まりません";

const driver = async (
  plan: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const errors: string[] = [];
  seen = undefined;
  let result: Awaited<ReturnType<typeof renderView>>;
  try {
    result = await renderView(
      RoundTrip,
      { init: asJsonValue(plan.init), extra: asJsonValue(plan.extra), keys: plan.keys },
      { onError: (error) => errors.push(error instanceof Error ? error.message : String(error)) },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    observe("outcome", { step: 0, kind: message.includes(TOO_BIG) ? "too-big" : "threw", message });
    return;
  }
  const { screen, user } = result;
  observe("outcome", { step: 0, kind: "ok" });
  observe("render", { step: 0, ...lastSeen() });
  observe("ids", { step: 0, ids: describeIds(screen.message) });
  for (const [index, step] of plan.steps.entries()) {
    const ephemeralsBefore = screen.ephemerals().length;
    const errorsBefore = errors.length;
    pending = asJsonValue(step.value);
    seen = undefined;
    await user.click(`set-${step.slot}`);
    const ephemerals = screen.ephemerals().slice(ephemeralsBefore);
    const newErrors = errors.slice(errorsBefore);
    const kind =
      newErrors.length > 0
        ? newErrors.every((message) => message.includes(TOO_BIG))
          ? "too-big"
          : "error"
        : ephemerals.length > 0
          ? "ephemeral"
          : "ok";
    observe("outcome", { step: index + 1, kind, ephemerals, errors: newErrors });
    // 収まらなかった操作の後は、メッセージが前の状態のまま残る。その先は約束がないので止める
    if (kind !== "ok") return;
    observe("render", { step: index + 1, ...lastSeen() });
    observe("ids", { step: index + 1, ids: describeIds(screen.message) });
  }
};

// ---------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------

const valuesAt = (trace: readonly Observation[], checkpoint: string) =>
  trace.filter((o) => o.checkpoint === checkpoint).map((o) => o.value as { step: number });

/** 保存と読み戻しのルール */
const checkRoundTrip = (plan: History, trace: readonly Observation[], expected: Expected) => {
  const law = "保存と読み戻し";
  const outcomes = valuesAt(trace, "outcome") as { step: number; kind: string }[];
  const renders = valuesAt(trace, "render") as { step: number; props: Json; states: Json[] }[];
  for (const outcome of outcomes) {
    const owed = expected.renders[outcome.step];
    if (owed === undefined) return violation("outcome", "history にない操作の結果がある", law);
    const allowed = owed.surelyFits ? ["ok"] : ["ok", "too-big"];
    if (!allowed.includes(outcome.kind)) {
      return violation(
        "outcome",
        `操作 ${outcome.step} の応答が ${allowed.join(" か ")} でない`,
        law,
        {
          actual: outcome,
          expected: allowed,
        },
      );
    }
  }
  const last = outcomes.at(-1);
  // 応答が ok で終わった history は、最後の操作まで描画を記録している
  if (last?.kind === "ok" && last.step !== plan.steps.length) {
    return violation("outcome", "最後の操作まで進んでいない", law);
  }
  for (const render of renders) {
    const owed = expected.renders[render.step];
    if (owed === undefined) return violation("render", "history にない描画がある", law);
    // view が見た値も、値が undefined のプロパティを無いものとし、-0 を 0 とみなして比べる
    const verdict =
      differs(
        "render",
        law,
        stored(render.props),
        owed.props,
        `操作 ${render.step} の後の props`,
      ) ??
      differs(
        "render",
        law,
        render.states.map((value) => stored(value)),
        owed.states,
        `操作 ${render.step} の後の state`,
      );
    if (verdict !== undefined) return verdict;
  }
  return pass;
};

/** 100 文字のルール */
const checkCustomIds = (_plan: History, trace: readonly Observation[], expected: Expected) => {
  const law = "100 文字";
  const all = valuesAt(trace, "ids") as {
    step: number;
    ids: {
      length: number;
      decoded: { view: string; version: string; props: Json; saved: Json[] | null } | null;
    }[];
  }[];
  for (const { step, ids } of all) {
    const owed = expected.renders[step];
    if (owed === undefined) return violation("ids", "history にない描画がある", law);
    if (ids.length === 0)
      return violation("ids", `操作 ${step} の後のメッセージに custom_id がない`, law);
    for (const id of ids) {
      if (id.length > MAX_CUSTOM_ID) {
        return violation("ids", `操作 ${step} の後の custom_id が ${id.length} 文字`, law, {
          actual: id.length,
          expected: `<= ${MAX_CUSTOM_ID}`,
        });
      }
      const verdict = differs(
        "ids",
        law,
        id.decoded === null
          ? null
          : {
              view: id.decoded.view,
              version: id.decoded.version,
              props: stored(id.decoded.props),
              saved: (id.decoded.saved ?? []).map((value) => canonical(stored(value))).sort(),
            },
        { view: VIEW_NAME, version: VIEW_VERSION, props: owed.props, saved: owed.saved },
        `操作 ${step} の後の custom_id を decodeCustomId で読んだ中身`,
      );
      if (verdict !== undefined) return verdict;
    }
  }
  return pass;
};

/** history が通った状態 */
const reachedStates = (plan: History, trace: readonly Observation[]): string[] => {
  const outcomes = valuesAt(trace, "outcome") as { step: number; kind: string }[];
  const okSteps = new Set(outcomes.filter((o) => o.kind === "ok").map((o) => o.step));
  const hasUndefined = (value: Json | undefined): boolean =>
    value === undefined ||
    (value !== null &&
      typeof value === "object" &&
      (Array.isArray(value)
        ? value.some(hasUndefined)
        : Object.values(value).some((item) => item === undefined || hasUndefined(item))));
  const states: string[] = [];
  if (okSteps.has(1) && (hasUndefined(plan.init) || hasUndefined(plan.extra))) {
    states.push("props に undefined");
  }
  if (plan.steps.some((s, i) => okSteps.has(i + 2) && hasUndefined(s.value))) {
    states.push("state に undefined");
  }
  const initial = (slot: number) => (slot === 0 ? stored(plan.init) : null);
  if (
    plan.steps.some(
      (s, i) =>
        okSteps.has(i + 2) &&
        canonical(stored(s.value)) === canonical(initial(s.slot)) &&
        plan.steps.slice(0, i).some((p) => p.slot === s.slot),
    )
  ) {
    states.push("初期値に戻す");
  }
  if (
    plan.keys.some((k) => /^\d+$/.test(k)) &&
    plan.steps.some((s, i) => s.slot >= 2 && okSteps.has(i + 1))
  ) {
    states.push("整数の形の key の子");
  }
  if (outcomes.some((o) => o.kind === "too-big")) states.push("収まらない");
  return states;
};

// ---------------------------------------------------------------------------
// 保存と読み戻し、100 文字
// ---------------------------------------------------------------------------

const roundTripHistories = {
  arbitrary: historyArb,
  runs: 40,
  fixedSeeds: [20261214],
  states: ["props に undefined", "state に undefined", "初期値に戻す", "整数の形の key の子"],
  measured: ["収まらない"],
  constructed: [
    {
      name: "props に undefined のプロパティ",
      enters: ["props に undefined"],
      build: (h: History): History => ({
        ...h,
        init: { a: undefined },
        extra: null,
        keys: [],
        steps: [{ slot: 1, value: 1 }],
      }),
    },
    {
      name: "state に undefined のプロパティを入れてもう一度押す",
      enters: ["state に undefined"],
      build: (h: History): History => ({
        ...h,
        init: null,
        extra: null,
        keys: [],
        steps: [
          { slot: 1, value: { a: 1, b: undefined } },
          { slot: 1, value: 2 },
        ],
      }),
    },
    {
      name: "変えた state を初期値に戻す",
      enters: ["初期値に戻す"],
      build: (h: History): History => ({
        ...h,
        init: 3,
        extra: null,
        keys: [],
        steps: [
          { slot: 0, value: 4 },
          { slot: 0, value: 3 },
          { slot: 1, value: true },
        ],
      }),
    },
    {
      name: "値が undefined のプロパティを持つ値で初期値に戻す",
      enters: ["初期値に戻す", "state に undefined"],
      build: (h: History): History => ({
        ...h,
        init: { a: 1 },
        extra: null,
        keys: [],
        steps: [
          { slot: 0, value: 2 },
          { slot: 0, value: { a: 1, b: undefined } },
          { slot: 1, value: true },
        ],
      }),
    },
    {
      name: "整数の形の key の子の state を変える",
      enters: ["整数の形の key の子"],
      build: (h: History): History => ({
        ...h,
        init: null,
        extra: null,
        keys: ["01", "0"],
        steps: [
          { slot: 2, value: "x" },
          { slot: 3, value: [1] },
          { slot: 2, value: null },
        ],
      }),
    },
  ],
};

describe("custom_id への保存と読み戻し", () => {
  oracleProperty({
    id: "custom-id-round-trip",
    law: {
      statement:
        "JSON として保存できるどんな props と、どんな setState の並びでも、各操作の後に view が見る props と state は、その値を JSON として保存した値と等しい。値が undefined のプロパティは無いものとして扱い、オブジェクトのキーの順番は保存しない。",
      authority:
        "README.md「custom_id（または外部のストア）に保存した props と state からメッセージを描画し直して」; docs/guide/02-state.md「state は interaction をまたいで保存され」「JSON として保存できる値」; src/core/json.ts「undefined のプロパティは JSON 化で消えるだけなので許す」; Decision by elecdeer (GitHub elecdeer), 2026-12-14: オブジェクトのキーの順番は保存しない",
      limits:
        '-0 と 0 は区別しない。サロゲートの片割れを含む文字列は作らない。storage: "store" の view は確かめない。大きさの上限が 100 文字を超えうる操作では「収まらない」エラーも認め、その後の操作は確かめない。',
    },
    histories: roundTripHistories,
    resolve,
    model,
    driver,
    reached: reachedStates,
    check: checkRoundTrip,
    owns: [
      "src/runtime/custom-id.ts#encodeCustomId",
      "src/runtime/custom-id.ts#decodeCustomId",
      "src/core/json.ts#jsonEqual",
    ],
    calibrations: [
      {
        name: "読み戻した state が別の値",
        law: "保存と読み戻し",
        history: { constructed: "整数の形の key の子の state を変える" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "render" && (o.value as { step: number }).step === 2
              ? { ...o, value: { ...(o.value as object), states: [null, null, "x", "壊れた値"] } }
              : o,
          ),
      },
      {
        name: "操作が期限切れになる",
        law: "保存と読み戻し",
        history: { constructed: "props に undefined のプロパティ" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "outcome" && (o.value as { step: number }).step === 1
              ? { ...o, value: { step: 1, kind: "ephemeral" } }
              : o,
          ),
      },
    ],
  });

  oracleProperty({
    id: "custom-id-length",
    law: {
      statement:
        "描画に成功したどの view でも、出てくる custom_id はすべて 100 コードポイント以内で、decodeCustomId で同じ view 名、バージョン、props と、初期値と違う state の値が読める。",
      authority:
        "docs/guide/02-state.md「custom_id は 100 文字までです」「初期値と同じ値の state を保存しません」; docs/design.md「Discord は custom_id の 100 文字の上限をコードポイントで数え」",
      limits:
        'state がどの位置とフックの番号で保存されるかは確かめず、初期値と違う state の値の集まりだけを比べる。-0 と 0 は区別しない。storage: "store" の view は確かめない。',
    },
    histories: roundTripHistories,
    resolve,
    model,
    driver,
    reached: reachedStates,
    check: checkCustomIds,
    owns: [
      "src/runtime/custom-id.ts#encodeCustomId",
      "src/runtime/custom-id.ts#decodeCustomId",
      "src/core/json.ts#jsonEqual",
    ],
    calibrations: [
      {
        name: "101 文字の custom_id",
        law: "100 文字",
        history: { constructed: "変えた state を初期値に戻す" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "ids"
              ? {
                  ...o,
                  value: {
                    ...(o.value as object),
                    ids: (o.value as { ids: { length: number }[] }).ids.map((id) => ({
                      ...id,
                      length: 101,
                    })),
                  },
                }
              : o,
          ),
      },
      {
        name: "初期値に戻した state も custom_id に入る",
        law: "100 文字",
        history: { constructed: "変えた state を初期値に戻す" },
        corrupt: (trace) =>
          trace.map((o) => {
            if (o.checkpoint !== "ids") return o;
            const value = o.value as { step: number; ids: { decoded: { saved: Json[] } | null }[] };
            return {
              ...o,
              value: {
                ...value,
                ids: value.ids.map((id) =>
                  id.decoded === null
                    ? id
                    : { ...id, decoded: { ...id.decoded, saved: [...id.decoded.saved, 3] } },
                ),
              },
            };
          }),
      },
    ],
  });
});

// ---------------------------------------------------------------------------
// 読み取り
// ---------------------------------------------------------------------------

/** decodeCustomId に渡す文字列の作り方 */
interface DecodeHistory {
  readonly prefix: string;
  readonly body: string;
}

// base32768 の文字（漢字・ハングル）と、範囲外の文字、区切り、サロゲートの片割れを混ぜる
const decodeUnitArb = fc.oneof(
  fc.constantFrom(
    "一",
    "丁",
    "鿿",
    "㐀",
    "가",
    "힣",
    "豈",
    ":",
    "a",
    "0",
    "\u0000",
    "\ud800",
    "\udfff",
  ),
  fc.string({ unit: "binary", minLength: 1, maxLength: 1 }),
);
const decodeArb: fc.Arbitrary<DecodeHistory> = fc.record({
  prefix: fc.constantFrom("", "d3i:", "d3r:", "d3c:", "d2:", "d3i:rt:0", "d3r:rt:0", "x3i:rt:0"),
  body: fc.string({ unit: decodeUnitArb, maxLength: 40 }),
});

describe("decodeCustomId", () => {
  oracleProperty({
    id: "decode-custom-id-total",
    law: {
      statement:
        "どんな文字列を渡しても decodeCustomId は例外を投げず、d3i: か d3r: で始まらなければ undefined を返す。",
      authority:
        "src/runtime/custom-id.ts decodeCustomId の JSDoc「disact が作ったものでなければ undefined を返す」と、encodeCustomId の JSDoc の形式 `d3<i|r>:<view>:<version><handler><data>`",
      limits:
        "d3i: か d3r: で始まる文字列では、何が返るかは確かめない（例外を投げないことだけを確かめる）。",
    },
    histories: {
      arbitrary: decodeArb,
      runs: 300,
      fixedSeeds: [20261214],
      states: ["disact の形", "disact の形でない"],
      constructed: [
        {
          name: "disact の形の壊れた文字列",
          enters: ["disact の形"],
          build: (h: DecodeHistory): DecodeHistory => ({ ...h, prefix: "d3i:rt:0" }),
        },
        {
          name: "disact の形でない文字列",
          enters: ["disact の形でない"],
          build: (h: DecodeHistory): DecodeHistory => ({ ...h, prefix: "x3i:rt:0" }),
        },
      ],
    },
    model: (plan) => {
      const text = plan.prefix + plan.body;
      return { disact: text.startsWith("d3i:") || text.startsWith("d3r:") };
    },
    driver: (plan, observe) => {
      const text = plan.prefix + plan.body;
      observe(
        "reach",
        text.startsWith("d3i:") || text.startsWith("d3r:") ? "disact の形" : "disact の形でない",
      );
      try {
        const data = decodeCustomId(text);
        observe("result", { threw: false, undefined: data === undefined });
      } catch (error) {
        observe("result", {
          threw: true,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
    check: (_plan, trace, expected) => {
      const law = "読み取り";
      const result = trace.find((o) => o.checkpoint === "result")?.value as
        | { threw: boolean; undefined?: boolean }
        | undefined;
      if (result === undefined) return violation("result", "結果が記録されていない", law);
      return (
        differs("result", law, result.threw, false, "decodeCustomId が例外を投げた") ??
        (expected.disact
          ? undefined
          : differs(
              "result",
              law,
              result.undefined,
              true,
              "disact の形でないのに undefined でない",
            )) ??
        pass
      );
    },
    owns: ["src/runtime/custom-id.ts#decodeCustomId"],
    calibrations: [
      {
        name: "例外を投げる",
        law: "読み取り",
        history: { constructed: "disact の形の壊れた文字列" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "result" ? { ...o, value: { threw: true, message: "x" } } : o,
          ),
      },
      {
        name: "disact の形でない文字列を読めたことにする",
        law: "読み取り",
        history: { constructed: "disact の形でない文字列" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "result" ? { ...o, value: { threw: false, undefined: false } } : o,
          ),
      },
    ],
  });
});
