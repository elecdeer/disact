/*
 * この oracle は、view が props と state を保存し（storage: "inline" なら custom_id に、"store" なら
 * store に）、次の interaction でそれを読み戻して描画し直すという約束と、コマンドから開いた modal が
 * openModal の props を custom_id に入れ、送信のときに onSubmit に渡すという約束を受け持つ。約束は
 * `renderView` と `renderCommand` で操作した後に view と onSubmit が見る値、メッセージと modal に出た
 * custom_id、その読み取り（`decodeCustomId`、`decodeCommandModalCustomId`、store の load）で確かめる。
 * 受け持つコードは src/runtime/custom-id.ts の encodeCustomId、decodeCustomId、
 * encodeCommandModalCustomId、decodeCommandModalCustomId、parseSnapshot、src/core/json.ts#jsonEqual、
 * src/runtime/store.ts#createMemoryStateStore、src/cloudflare/index.ts#createDurableObjectStateStore。
 *
 * ```tsx
 * await renderView(View, { init: { filter: undefined }, … }); await user.click("set-1") // setS(v)
 * // → view が見る props は { init: {}, … }、state は v を JSON として保存した値（inline でも store でも）
 * // → 初期値と同じ値に戻した state は保存しない
 * // → inline の custom_id は 100 文字以内で、decodeCustomId で同じ props と state が読める
 * // → store の custom_id はどれも store の同じ場所を指し、そこから同じ props と state が読める
 * openModal({ prefix: "大", suffix: undefined }); await user.submitModal(…)
 * // → onSubmit は props { prefix: "大" } を受け取る。modal の custom_id は 100 文字以内
 * decodeCustomId("d3i:rt:0一一壊れた文字列") // → 例外を投げない
 * decodeCommandModalCustomId("hello") // → undefined
 * ```
 *
 * `{ filter: undefined }` は型（JsonCompatible）の上では JSON として保存できる値で、JSON にすれば
 * `{}` になる。では、保存して読み戻した後の view や onSubmit は何を見るか。CBOR は undefined を
 * 書けるので、書き出しで落とさなければ読み戻しで拒まれ、ボタンや modal の送信が「期限切れ」になる
 * （#34 は view の custom_id、#37 はコマンドの modal の custom_id で、この形で壊れていた）。保存先が
 * 変わっても同じ問いが残る。メモリの store はオブジェクトをそのまま持ち、Durable Object の store は
 * JSON 文字列にして持つので、同じ view でも保存先によって読み戻す値の作り方が違う。
 *
 * 動く部分は 4 つある。保存（snapshot）は、初期値と違う state だけを位置とフックの番号で拾う。
 * 詰め物（pack と CBOR と base32768）は、その snapshot や modal の props を 1 文字 15 ビットの文字列に
 * する。store は、snapshot を instance ID ごとに持ち、custom_id にはその参照だけを入れる。
 * 読み戻し（decode と store の load）は、それらから snapshot や props を作り直し、形が違えば
 * undefined を返す。
 *
 * 保存と読み戻し：JSON として保存できるどんな props と、どんな setState の並びでも、どの保存先でも、
 * 各操作の後に view が見る props と state は、その値を JSON として保存した値と等しい（README
 * 「custom_id（または外部のストア）に保存した props と state からメッセージを描画し直して」、
 * docs/guide/02-state.md「state は interaction をまたいで保存され」「JSON として保存できる値」、
 * src/core/json.ts「undefined のプロパティは JSON 化で消えるだけなので許す」）。値が undefined の
 * プロパティは無いものとして扱う。破れると、利用者には「期限切れ」か、別の値の state が見える。
 * store の view は custom_id に参照だけを入れるので、値の大きさによらず「収まらない」エラーにならない
 * （docs/guide/02-state.md「state の量の制限はストアしだいです」）。
 *
 * 100 文字：描画に成功したどの view でも、出てくる custom_id はすべて 100 コードポイント以内で
 * （docs/guide/02-state.md「custom_id は 100 文字までです」、docs/design.md「Discord は custom_id の
 * 100 文字の上限をコードポイントで数え」）、同じ view 名、バージョン、props と、初期値と違う state の
 * 値が読める（「初期値と同じ値の state を保存しません」）。inline の view では decodeCustomId で
 * custom_id から読み、store の view では、どの操作の後の custom_id もメッセージを最初に描画したときと
 * 同じ store の場所を指し、そこから読む（src/cloudflare/index.ts DisactStateObject の JSDoc
 * 「メッセージ 1 つにつき 1 つ使う」）。
 *
 * コマンドの modal の保存と読み戻し：JSON として保存できるどんな props と、どんなコマンド名でも、
 * openModal で開いた modal を送信すると、onSubmit はその props を JSON として保存した値で受け取り、
 * 期限切れにならない（docs/guide/06-modal.md「`onSubmit` は、submit された値と `openModal` に渡した
 * props を受け取り」、src/runtime/command.ts「props は submit のときに onSubmit に渡る」）。
 * 収まらない props では openModal がエラーになる（「収まらなければエラー」）。
 *
 * コマンドの modal の 100 文字：開けたどの modal でも、custom_id は 100 コードポイント以内で、
 * decodeCommandModalCustomId でコマンド名と、props を JSON として保存した値が読める（docs/design.md
 * 「modal の custom_id にはコマンド名と props を入れる」）。
 *
 * 読み取り：どんな文字列を渡しても decodeCustomId は例外を投げず、`d3i:` か `d3r:` で始まらなければ
 * undefined を返す（src/runtime/custom-id.ts の JSDoc「disact が作ったものでなければ undefined を
 * 返す」と、そこに書かれた形式 `d3<i|r>:<view>:<version><handler><data>`）。
 * decodeCommandModalCustomId も例外を投げず、`d3c:` で始まらなければ undefined を返す（JSDoc
 * 「その形でなければ undefined を返す」と形式 `d3c:<command>:<props>`）。
 *
 * view の model は history だけから、各操作の後の props と state を「JSON として保存した値」として
 * 計算する。history は保存先（inline、メモリの store、Durable Object の store）、props（init、extra、
 * 子の key の並び）と、どのボタンでどの値を setState するかの並びで、値が undefined のプロパティ、
 * 初期値に戻す操作、整数の形の key（"0" と "01"）、inline には収まらない大きさの値を store に保存する
 * history を必ず通る。driver は view の描画のたびに props と state を写し取り、押した後の応答の種類と、
 * メッセージのすべての custom_id とその中身（store の参照なら store から読んだもの）を記録する。
 * instance ID は乱数なので、history の中で何番目に出てきた場所かで記録する。check は操作ごとに
 * 比べる。inline の custom_id に収まるかは model が大きさの上限から判定し、上限が 100 文字を超えうる
 * 操作だけは「収まらない」エラーも認める。Durable Object の store は、DisactStateObject を
 * ctx.storage だけメモリ上の Map に置き換えて Node で動かす（値は保存と読み出しのたびに複製する）。
 *
 * modal の model は、openModal の props を JSON として保存した値と、custom_id の長さの上限を計算する。
 * history はコマンド名（漢字の名前と 32 文字の名前を含む）と props で、値が undefined のプロパティを
 * 持つ props を必ず通る。driver は renderCommand でコマンドを実行し、開いた modal の custom_id と、
 * 送信した後に onSubmit が受け取った props と、期限切れなどの応答を記録する。
 *
 * 決めたこと：Decision by elecdeer (GitHub elecdeer), 2026-12-14: オブジェクトのキーの順番は保存しない。
 * 比べるときはキーの順番を見ない。
 *
 * 確かめないこと：`-0` が `0` になるか（JSON にすれば 0 になるが、決まっていないので両方を認める）。
 * サロゲートの片割れを含む文字列（UTF-8 にできないので、生成しない）。初期値と違う state を拾う
 * renderer の snapshot は、Suspense などのルールと同じ関数にあるので、この oracle では受け持たない
 * （振る舞いは 100 文字のルールで確かめる）。store の compare-and-set による同時の操作の競合と、
 * Durable Object の ttlMs による削除（操作は 1 つずつ順に送る）。modal の入力値と schema の検証。
 * inline の custom_id に収まるかの判定そのものの境界は、大きさの上限が 100 文字を超える操作で両方を
 * 認めるので、ちょうど 100 文字の前後は 100 文字のルールでだけ確かめる。
 */
import fc from "fast-check";
import { differs, type Observation, oracleProperty, pass, violation } from "@tanstack/oracles";
import { describe, vi } from "vite-plus/test";
import { createDurableObjectStateStore, DisactStateObject } from "../cloudflare/index.ts";
import type { JsonValue } from "../core/json.ts";
import {
  ActionRow,
  Button,
  createMemoryStateStore,
  defineCommand,
  defineModal,
  defineView,
  Modal,
  type StateStore,
  TextDisplay,
  TextInputField,
  useState,
} from "../index.ts";
import { decodeCustomId, renderCommand, renderView } from "../testing/index.ts";
import { decodeCommandModalCustomId } from "./custom-id.ts";

// Durable Object の store を Node で動かす。DurableObject の基底クラスは ctx を持つだけにし、
// ctx.storage はメモリ上の Map で置き換える（下の durableObjectStore）
vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    readonly ctx: unknown;
    constructor(ctx: unknown) {
      this.ctx = ctx;
    }
  },
}));

/** history で使う JSON の値。オブジェクトの値には undefined を許す（型の JsonCompatible と同じ） */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json | undefined };

/** 1 回のクリック：どのボタン（state の場所）で、どの値を setState するか */
interface Step {
  readonly slot: number;
  readonly value: Json;
}

/**
 * view の props と state の保存先。inline は custom_id、memory は createMemoryStateStore、
 * durable-object は createDurableObjectStateStore に保存する
 */
type Storage = "inline" | "memory" | "durable-object";

interface History {
  readonly storage: Storage;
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
// 長い文字列もときどき作る。inline の view では収まらず、store の view では保存できる大きさ
const stringArb = fc.oneof(
  { weight: 9, arbitrary: fc.string({ unit: "binary", maxLength: 4 }) },
  { weight: 1, arbitrary: fc.string({ unit: "binary", minLength: 60, maxLength: 120 }) },
);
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
  storage: fc.constantFrom<Storage>("inline", "memory", "durable-object"),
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
    /** inline の view で、custom_id の長さの上限が 100 文字以内か */
    readonly inlineFits: boolean;
    /** 必ず保存できるか（store の view か、inline で上限が 100 文字以内） */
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
      inlineFits: idBound <= MAX_CUSTOM_ID,
      // store の view は custom_id に参照だけを入れるので、値の大きさによらず保存できる
      surelyFits: plan.storage !== "inline" || idBound <= MAX_CUSTOM_ID,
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

const RoundTripComponent = (props: {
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
};

/** 同じ描画関数を、保存先だけ変えて定義する */
const views = {
  inline: defineView({ name: VIEW_NAME, version: VIEW_VERSION }, RoundTripComponent),
  store: defineView(
    { name: VIEW_NAME, version: VIEW_VERSION, storage: "store" },
    RoundTripComponent,
  ),
};

/**
 * createDurableObjectStateStore に渡す namespace。instance ID ごとに DisactStateObject を 1 つ作り、
 * ctx.storage は Durable Object と同じく、値を複製して保存し、複製して返す Map にする
 */
const durableObjectStore = (): StateStore => {
  const objects = new Map<string, DisactStateObject>();
  const getByName = (name: string): DisactStateObject => {
    const existing = objects.get(name);
    if (existing !== undefined) return existing;
    const data = new Map<string, unknown>();
    const storage = {
      get: async (key: string) => structuredClone(data.get(key)),
      put: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
      setAlarm: async () => {},
      deleteAll: async () => data.clear(),
    };
    // 基底クラスは vi.mock で ctx を持つだけにしている
    const created = new (DisactStateObject as unknown as new (ctx: unknown) => DisactStateObject)({
      storage,
    });
    objects.set(name, created);
    return created;
  };
  return createDurableObjectStateStore({ getByName } as unknown as Parameters<
    typeof createDurableObjectStateStore
  >[0]);
};

const storeOf = (storage: Storage): StateStore | undefined =>
  storage === "memory"
    ? createMemoryStateStore()
    : storage === "durable-object"
      ? durableObjectStore()
      : undefined;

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

/** snapshot の state を、値だけの並びにする */
const savedValues = (state: Record<string, Record<string, unknown>>): unknown[] =>
  Object.values(state).flatMap((states) => Object.values(states));

/**
 * custom_id を、長さと decodeCustomId で読めた中身として記録する。
 * store の参照なら、その instance ID で store から読んだ props と state を中身にする。
 * instance ID は毎回違う乱数なので、history の中で何番目に出てきたものかで記録する
 */
const describeIds = async (
  message: unknown,
  store: StateStore | undefined,
  ordinal: (instanceId: string) => number,
) =>
  Promise.all(
    collectCustomIds(message).map(async (id) => {
      const data = decodeCustomId(id);
      if (data === undefined) return { length: Array.from(id).length, decoded: null };
      const { view, version, payload } = data;
      const snapshot =
        payload.kind === "inline"
          ? payload.snapshot
          : (await store?.load(payload.instanceId))?.snapshot;
      return {
        length: Array.from(id).length,
        decoded: {
          view,
          version,
          kind: payload.kind,
          instance: payload.kind === "ref" ? ordinal(payload.instanceId) : null,
          props: snapshot === undefined ? null : structuredClone(snapshot.props),
          saved: snapshot === undefined ? null : structuredClone(savedValues(snapshot.state)),
        },
      };
    }),
  );

const TOO_BIG = "custom_id に収まりません";

const driver = async (
  plan: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const errors: string[] = [];
  seen = undefined;
  const store = storeOf(plan.storage);
  const instances: string[] = [];
  const ordinal = (instanceId: string): number => {
    if (!instances.includes(instanceId)) instances.push(instanceId);
    return instances.indexOf(instanceId);
  };
  let result: Awaited<ReturnType<typeof renderView>>;
  try {
    result = await renderView(
      plan.storage === "inline" ? views.inline : views.store,
      { init: asJsonValue(plan.init), extra: asJsonValue(plan.extra), keys: plan.keys },
      {
        ...(store === undefined ? {} : { store }),
        onError: (error) => errors.push(error instanceof Error ? error.message : String(error)),
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    observe("outcome", { step: 0, kind: message.includes(TOO_BIG) ? "too-big" : "threw", message });
    return;
  }
  const { screen, user } = result;
  observe("outcome", { step: 0, kind: "ok" });
  observe("render", { step: 0, ...lastSeen() });
  observe("ids", { step: 0, ids: await describeIds(screen.message, store, ordinal) });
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
    observe("ids", { step: index + 1, ids: await describeIds(screen.message, store, ordinal) });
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
const checkCustomIds = (plan: History, trace: readonly Observation[], expected: Expected) => {
  const law = "100 文字";
  const all = valuesAt(trace, "ids") as {
    step: number;
    ids: {
      length: number;
      decoded: {
        view: string;
        version: string;
        kind: string;
        instance: number | null;
        props: Json | null;
        saved: Json[] | null;
      } | null;
    }[];
  }[];
  const kind = plan.storage === "inline" ? "inline" : "ref";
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
              kind: id.decoded.kind,
              props: id.decoded.props === null ? null : stored(id.decoded.props),
              saved:
                id.decoded.saved === null
                  ? null
                  : id.decoded.saved.map((value) => canonical(stored(value))).sort(),
            },
        { view: VIEW_NAME, version: VIEW_VERSION, kind, props: owed.props, saved: owed.saved },
        kind === "inline"
          ? `操作 ${step} の後の custom_id を decodeCustomId で読んだ中身`
          : `操作 ${step} の後の custom_id が指す store の中身`,
      );
      if (verdict !== undefined) return verdict;
      // store の view は、メッセージ 1 つにつき store の場所を 1 つ使う。どの custom_id も最初の場所を指す
      if (kind === "ref" && id.decoded?.instance !== 0) {
        return violation(
          "ids",
          `操作 ${step} の後の custom_id が、最初と別の store の場所を指している`,
          law,
          { actual: id.decoded?.instance, expected: 0 },
        );
      }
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
  if (plan.storage !== "inline" && plan.steps.some((_, i) => okSteps.has(i + 1))) {
    states.push(plan.storage === "memory" ? "memory の store" : "Durable Object の store");
    const { renders } = model(plan);
    if (renders.some((render, step) => okSteps.has(step) && !render.inlineFits)) {
      states.push("custom_id に収まらない値を store に保存");
    }
  }
  return states;
};

// ---------------------------------------------------------------------------
// 保存と読み戻し、100 文字
// ---------------------------------------------------------------------------

const roundTripHistories = {
  arbitrary: historyArb,
  runs: 60,
  fixedSeeds: [20261214],
  states: [
    "props に undefined",
    "state に undefined",
    "初期値に戻す",
    "整数の形の key の子",
    "memory の store",
    "Durable Object の store",
    "custom_id に収まらない値を store に保存",
  ],
  measured: ["収まらない"],
  constructed: [
    {
      name: "custom_id に収まらない大きさの state を store に保存する",
      enters: ["memory の store", "custom_id に収まらない値を store に保存"],
      build: (h: History): History => ({
        ...h,
        storage: "memory",
        init: null,
        extra: null,
        keys: ["x"],
        steps: [
          { slot: 2, value: "あ".repeat(120) },
          { slot: 1, value: { a: "x".repeat(80), b: undefined } },
          { slot: 2, value: null },
        ],
      }),
    },
    {
      name: "Durable Object に undefined のプロパティと大きな値を保存する",
      enters: [
        "Durable Object の store",
        "props に undefined",
        "state に undefined",
        "初期値に戻す",
        "custom_id に収まらない値を store に保存",
      ],
      build: (h: History): History => ({
        ...h,
        storage: "durable-object",
        init: { a: undefined, b: "い".repeat(100) },
        extra: null,
        keys: ["01"],
        steps: [
          { slot: 0, value: 1 },
          { slot: 2, value: { k: undefined } },
          { slot: 0, value: { a: undefined, b: "い".repeat(100) } },
          { slot: 1, value: true },
        ],
      }),
    },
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
        "JSON として保存できるどんな props と、どんな setState の並びでも、どの保存先（custom_id、メモリの store、Durable Object の store）でも、各操作の後に view が見る props と state は、その値を JSON として保存した値と等しい。値が undefined のプロパティは無いものとして扱い、オブジェクトのキーの順番は保存しない。store の view は値の大きさによらず保存できる。",
      authority:
        "README.md「custom_id（または外部のストア）に保存した props と state からメッセージを描画し直して」; docs/guide/02-state.md「state は interaction をまたいで保存され」「JSON として保存できる値」「state の量の制限はストアしだいです」; src/core/json.ts「undefined のプロパティは JSON 化で消えるだけなので許す」; Decision by elecdeer (GitHub elecdeer), 2026-12-14: オブジェクトのキーの順番は保存しない",
      limits:
        "-0 と 0 は区別しない。サロゲートの片割れを含む文字列は作らない。inline の view で大きさの上限が 100 文字を超えうる操作では「収まらない」エラーも認め、その後の操作は確かめない。store の同時の操作の競合と ttlMs による削除は確かめない。",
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
      "src/runtime/custom-id.ts#parseSnapshot",
      "src/core/json.ts#jsonEqual",
      "src/runtime/store.ts#createMemoryStateStore",
      "src/cloudflare/index.ts#createDurableObjectStateStore",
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
        "描画に成功したどの view でも、出てくる custom_id はすべて 100 コードポイント以内で、同じ view 名、バージョン、props と、初期値と違う state の値が読める。inline の view では decodeCustomId で custom_id から読み、store の view では、どの custom_id もメッセージを最初に描画したときと同じ store の場所を指し、そこから読む。",
      authority:
        "docs/guide/02-state.md「custom_id は 100 文字までです」「初期値と同じ値の state を保存しません」「custom_id には参照だけを入れます」; docs/design.md「Discord は custom_id の 100 文字の上限をコードポイントで数え」; src/cloudflare/index.ts DisactStateObject の JSDoc「メッセージ 1 つにつき 1 つ使う」",
      limits:
        "state がどの位置とフックの番号で保存されるかは確かめず、初期値と違う state の値の集まりだけを比べる。-0 と 0 は区別しない。instance ID の値そのものは確かめず、同じ場所を指すかだけを比べる。",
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
      "src/runtime/custom-id.ts#parseSnapshot",
      "src/core/json.ts#jsonEqual",
      "src/runtime/store.ts#createMemoryStateStore",
      "src/cloudflare/index.ts#createDurableObjectStateStore",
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
  prefix: fc.constantFrom(
    "",
    "d3i:",
    "d3r:",
    "d3c:",
    "d3c:ask:",
    "d3c:感想:",
    "d2:",
    "d3i:rt:0",
    "d3r:rt:0",
    "x3i:rt:0",
  ),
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

// ---------------------------------------------------------------------------
// コマンドから開いた modal
// ---------------------------------------------------------------------------

/** openModal に渡す props と、modal を開くコマンドの名前 */
interface ModalHistory {
  readonly command: string;
  readonly props: { readonly [key: string]: Json | undefined };
}

// Discord のコマンド名は 1〜32 文字で、漢字なども使える。":" は使えない
const commandNameArb = fc.constantFrom(
  "ask",
  "a",
  "感想",
  "a-b_c",
  "x".repeat(32),
  "長".repeat(32),
);
const modalHistoryArb: fc.Arbitrary<ModalHistory> = fc.record({
  command: commandNameArb,
  props: fc.dictionary(keyArb, fc.option(jsonArb, { nil: undefined, freq: 4 }), {
    maxKeys: 3,
    noNullPrototype: true,
  }),
});

interface ExpectedModal {
  /** onSubmit が受け取る props（JSON として保存した値） */
  readonly props: Json | undefined;
  /** custom_id の長さの上限が 100 文字以内か */
  readonly surelyFits: boolean;
}

/** `d3c:<command>:<props>` の長さの上限。props は CBOR を 1 文字 15 ビットに詰める */
const modalModel = (plan: ModalHistory): ExpectedModal => {
  const props = stored(plan.props);
  const bound = 4 + Array.from(plan.command).length + 1 + Math.ceil((cborBound(props) * 8) / 15);
  return { props, surelyFits: bound <= MAX_CUSTOM_ID };
};

/** onSubmit が受け取った props。onSubmit が写し取る */
let submitted: { props: unknown } | undefined;
/** onSubmit が写し取った値。onSubmit の中で代入されるので、関数で読む */
const lastSubmitted = (): { props: unknown } | undefined => submitted;

const PropsModal = defineModal<{ readonly [key: string]: JsonValue }, { text: string }>(
  "oracle",
  (_, fields) => (
    <Modal title="oracle">
      <TextInputField field={fields.text} label="text" />
    </Modal>
  ),
);
const Submitted = defineView("submitted", () => <TextDisplay>submitted</TextDisplay>);

const modalDriver = async (
  plan: ModalHistory,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const errors: string[] = [];
  submitted = undefined;
  const commands = {
    [plan.command]: defineCommand({
      modal: PropsModal,
      // history の props は JSON として保存できる値（値が undefined のプロパティを含む）
      handle: (_, { openModal }) => openModal(plan.props as { [key: string]: JsonValue }),
      onSubmit: (_values, props, { reply }) => {
        submitted = { props: structuredClone(props) };
        return reply(Submitted, {});
      },
    }),
  };
  let result: Awaited<ReturnType<typeof renderCommand>>;
  try {
    result = await renderCommand(plan.command, {
      views: [Submitted],
      commands,
      onError: (error) => errors.push(error instanceof Error ? error.message : String(error)),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    observe("open", { kind: message.includes(TOO_BIG) ? "too-big" : "threw", message });
    return;
  }
  const { screen, user } = result;
  const customId = screen.modal?.custom_id;
  if (customId === undefined) {
    observe("open", { kind: "no-modal", errors, ephemerals: screen.ephemerals() });
    return;
  }
  observe("open", { kind: "ok" });
  const decoded = decodeCommandModalCustomId(customId);
  observe("id", {
    length: Array.from(customId).length,
    decoded:
      decoded === undefined
        ? null
        : { command: decoded.command, props: structuredClone(decoded.props) },
  });
  const errorsBefore = errors.length;
  await user.submitModal({ text: "v" });
  const received = lastSubmitted();
  observe("submit", {
    ephemerals: screen.ephemerals(),
    errors: errors.slice(errorsBefore),
    props: received === undefined ? null : received.props,
    called: received !== undefined,
  });
};

/** コマンドの modal の保存と読み戻しのルール */
const checkModalRoundTrip = (
  _plan: ModalHistory,
  trace: readonly Observation[],
  expected: ExpectedModal,
) => {
  const law = "コマンドの modal の保存と読み戻し";
  const open = trace.find((o) => o.checkpoint === "open")?.value as { kind: string } | undefined;
  if (open === undefined) return violation("open", "modal を開いた結果が記録されていない", law);
  const allowed = expected.surelyFits ? ["ok"] : ["ok", "too-big"];
  if (!allowed.includes(open.kind)) {
    return violation("open", `modal を開いた結果が ${allowed.join(" か ")} でない`, law, {
      actual: open,
      expected: allowed,
    });
  }
  if (open.kind !== "ok") return pass;
  const submit = trace.find((o) => o.checkpoint === "submit")?.value as
    | { ephemerals: string[]; errors: string[]; props: Json; called: boolean }
    | undefined;
  if (submit === undefined) return violation("submit", "送信の結果が記録されていない", law);
  return (
    differs(
      "submit",
      law,
      { called: submit.called, ephemerals: submit.ephemerals, errors: submit.errors },
      { called: true, ephemerals: [], errors: [] },
      "送信で onSubmit が呼ばれ、期限切れやエラーにならない",
    ) ??
    differs("submit", law, stored(submit.props), expected.props, "onSubmit が受け取った props") ??
    pass
  );
};

/** コマンドの modal の 100 文字のルール */
const checkModalCustomId = (
  plan: ModalHistory,
  trace: readonly Observation[],
  expected: ExpectedModal,
) => {
  const law = "コマンドの modal の 100 文字";
  const id = trace.find((o) => o.checkpoint === "id")?.value as
    | { length: number; decoded: { command: string; props: Json } | null }
    | undefined;
  if (id === undefined) return pass;
  if (id.length > MAX_CUSTOM_ID) {
    return violation("id", `modal の custom_id が ${id.length} 文字`, law, {
      actual: id.length,
      expected: `<= ${MAX_CUSTOM_ID}`,
    });
  }
  return (
    differs(
      "id",
      law,
      id.decoded === null ? null : { command: id.decoded.command, props: stored(id.decoded.props) },
      { command: plan.command, props: expected.props },
      "modal の custom_id を decodeCommandModalCustomId で読んだ中身",
    ) ?? pass
  );
};

/** history が通った状態 */
const reachedModalStates = (plan: ModalHistory, trace: readonly Observation[]): string[] => {
  const open = trace.find((o) => o.checkpoint === "open")?.value as { kind: string } | undefined;
  const states: string[] = [];
  if (open?.kind === "too-big") states.push("収まらない");
  if (open?.kind !== "ok") return states;
  if (Object.values(plan.props).some((value) => value === undefined)) {
    states.push("props に undefined");
  }
  // \w は ASCII の英数字と _ だけに一致する
  if (/[^\w-]/u.test(plan.command)) states.push("漢字のコマンド名");
  return states;
};

const modalHistories = {
  arbitrary: modalHistoryArb,
  runs: 60,
  fixedSeeds: [20261220],
  states: ["props に undefined", "漢字のコマンド名"],
  measured: ["収まらない"],
  constructed: [
    {
      name: "props に undefined のプロパティ",
      enters: ["props に undefined"],
      build: (h: ModalHistory): ModalHistory => ({
        ...h,
        command: "ask",
        props: { a: "大", b: undefined },
      }),
    },
    {
      name: "漢字のコマンド名と入れ子の undefined",
      enters: ["漢字のコマンド名"],
      build: (h: ModalHistory): ModalHistory => ({
        ...h,
        command: "感想",
        props: { k: { a: undefined, b: [1, -0] } },
      }),
    },
  ],
};

describe("コマンドから開いた modal の custom_id", () => {
  oracleProperty({
    id: "command-modal-round-trip",
    law: {
      statement:
        "JSON として保存できるどんな props でも、openModal で開いた modal を送信すると、onSubmit はその props を JSON として保存した値で受け取り、期限切れにならない。値が undefined のプロパティは無いものとして扱い、オブジェクトのキーの順番は保存しない。",
      authority:
        "docs/guide/06-modal.md「`onSubmit` は、submit された値と `openModal` に渡した props を受け取り」「custom_id は 100 文字までなので、props は小さな値にしてください（収まらなければエラー）」; src/runtime/command.ts「props は submit のときに onSubmit に渡る」「props は JSON として保存できる小さな値にする」; Decision by elecdeer (GitHub elecdeer), 2026-12-14: オブジェクトのキーの順番は保存しない",
      limits:
        "-0 と 0 は区別しない。サロゲートの片割れを含む文字列は作らない。大きさの上限が 100 文字を超えうる props では「収まらない」エラーも認める。modal の入力値と schema の検証は確かめない。",
    },
    histories: modalHistories,
    model: modalModel,
    driver: modalDriver,
    reached: reachedModalStates,
    check: checkModalRoundTrip,
    owns: [
      "src/runtime/custom-id.ts#encodeCommandModalCustomId",
      "src/runtime/custom-id.ts#decodeCommandModalCustomId",
    ],
    calibrations: [
      {
        name: "送信が期限切れになる",
        law: "コマンドの modal の保存と読み戻し",
        history: { constructed: "props に undefined のプロパティ" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "submit"
              ? {
                  ...o,
                  value: {
                    ...(o.value as object),
                    called: false,
                    ephemerals: ["このメッセージの操作は期限切れです"],
                  },
                }
              : o,
          ),
      },
      {
        name: "onSubmit が別の props を受け取る",
        law: "コマンドの modal の保存と読み戻し",
        history: { constructed: "漢字のコマンド名と入れ子の undefined" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "submit"
              ? { ...o, value: { ...(o.value as object), props: { k: "壊れた値" } } }
              : o,
          ),
      },
    ],
  });

  oracleProperty({
    id: "command-modal-custom-id-length",
    law: {
      statement:
        "openModal で開けたどの modal でも、custom_id は 100 コードポイント以内で、decodeCommandModalCustomId でコマンド名と、props を JSON として保存した値が読める。",
      authority:
        "docs/guide/06-modal.md「custom_id は 100 文字までなので」; docs/design.md「modal の custom_id にはコマンド名と props を入れる（`d3c:<command>:<props>`。props は CBOR を base32768 にしたもの）」; docs/design.md「Discord は custom_id の 100 文字の上限をコードポイントで数え」",
      limits: "-0 と 0 は区別しない。",
    },
    histories: modalHistories,
    model: modalModel,
    driver: modalDriver,
    reached: reachedModalStates,
    check: checkModalCustomId,
    owns: [
      "src/runtime/custom-id.ts#encodeCommandModalCustomId",
      "src/runtime/custom-id.ts#decodeCommandModalCustomId",
    ],
    calibrations: [
      {
        name: "101 文字の custom_id",
        law: "コマンドの modal の 100 文字",
        history: { constructed: "漢字のコマンド名と入れ子の undefined" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "id" ? { ...o, value: { ...(o.value as object), length: 101 } } : o,
          ),
      },
      {
        name: "別のコマンド名が読める",
        law: "コマンドの modal の 100 文字",
        history: { constructed: "props に undefined のプロパティ" },
        corrupt: (trace) =>
          trace.map((o) => {
            if (o.checkpoint !== "id") return o;
            const value = o.value as { decoded: { props: Json } | null };
            return {
              ...o,
              value: {
                ...value,
                decoded: value.decoded === null ? null : { ...value.decoded, command: "other" },
              },
            };
          }),
      },
    ],
  });
});

/** decodeCommandModalCustomId の読み取りのルールで、d3c: で始まるか */
const isCommandModalForm = (text: string): boolean => text.startsWith("d3c:");

describe("decodeCommandModalCustomId", () => {
  oracleProperty({
    id: "decode-command-modal-custom-id-total",
    law: {
      statement:
        "どんな文字列を渡しても decodeCommandModalCustomId は例外を投げず、d3c: で始まらなければ undefined を返す。",
      authority:
        "src/runtime/custom-id.ts decodeCommandModalCustomId の JSDoc「その形でなければ undefined を返す」と、encodeCommandModalCustomId の JSDoc の形式 `d3c:<command>:<props>`",
      limits:
        "d3c: で始まる文字列では、何が返るかは確かめない（例外を投げないことだけを確かめる）。",
    },
    histories: {
      arbitrary: decodeArb,
      runs: 300,
      fixedSeeds: [20261220],
      states: ["コマンドの modal の形", "コマンドの modal の形でない"],
      constructed: [
        {
          name: "コマンドの modal の形の壊れた文字列",
          enters: ["コマンドの modal の形"],
          build: (h: DecodeHistory): DecodeHistory => ({ ...h, prefix: "d3c:感想:" }),
        },
        {
          name: "view の custom_id の形の文字列",
          enters: ["コマンドの modal の形でない"],
          build: (h: DecodeHistory): DecodeHistory => ({ ...h, prefix: "d3i:rt:0" }),
        },
      ],
    },
    model: (plan) => ({ form: isCommandModalForm(plan.prefix + plan.body) }),
    driver: (plan, observe) => {
      const text = plan.prefix + plan.body;
      observe(
        "reach",
        isCommandModalForm(text) ? "コマンドの modal の形" : "コマンドの modal の形でない",
      );
      try {
        const data = decodeCommandModalCustomId(text);
        observe("result", { threw: false, undefined: data === undefined });
      } catch (error) {
        observe("result", {
          threw: true,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
    check: (_plan, trace, expected) => {
      const law = "コマンドの modal の読み取り";
      const result = trace.find((o) => o.checkpoint === "result")?.value as
        | { threw: boolean; undefined?: boolean }
        | undefined;
      if (result === undefined) return violation("result", "結果が記録されていない", law);
      return (
        differs("result", law, result.threw, false, "decodeCommandModalCustomId が例外を投げた") ??
        (expected.form
          ? undefined
          : differs(
              "result",
              law,
              result.undefined,
              true,
              "コマンドの modal の形でないのに undefined でない",
            )) ??
        pass
      );
    },
    owns: ["src/runtime/custom-id.ts#decodeCommandModalCustomId"],
    calibrations: [
      {
        name: "例外を投げる",
        law: "コマンドの modal の読み取り",
        history: { constructed: "コマンドの modal の形の壊れた文字列" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "result" ? { ...o, value: { threw: true, message: "x" } } : o,
          ),
      },
      {
        name: "形でない文字列を読めたことにする",
        law: "コマンドの modal の読み取り",
        history: { constructed: "view の custom_id の形の文字列" },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === "result" ? { ...o, value: { threw: false, undefined: false } } : o,
          ),
      },
    ],
  });
});
