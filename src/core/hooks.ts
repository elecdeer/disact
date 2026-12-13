import type { DisactNode, FunctionComponent } from "./element.ts";
import { DisactError, formatPath } from "./errors.ts";
import type { NodePath } from "./host.ts";
import { jsonEqual, type JsonValue, type RequireJson } from "./json.ts";

/** state の更新。値か、前の値から次の値を作る関数 */
export type StateUpdate<T> = T | ((previous: T) => T);

export type SetState<T> = (update: StateUpdate<T>) => void;

type HookSlot =
  | {
      readonly kind: "state";
      value: JsonValue;
      /** 初期値。これと同じ値は保存しない */
      readonly initial: JsonValue;
      /** useState<T> が作った SetState<T>。T ごとに型が違うので型を消して保持する */
      readonly setState: unknown;
    }
  | { readonly kind: "memo"; deps: readonly unknown[] | undefined; value: unknown };

/**
 * Context の値の受け渡し。描画時に引数で子へ渡す。
 * Context<T> は T について不変なので、キーは object として扱う
 */
export type ContextValues = ReadonlyMap<object, unknown>;

/**
 * 関数コンポーネント1つ分の、描画をまたいで残る情報。
 */
export interface Fiber {
  /** state の保存キー（path の id 列） */
  readonly key: string;
  readonly path: NodePath;
  readonly type: FunctionComponent<never>;
  readonly slots: HookSlot[];
  /** 今回の描画で呼ばれた hook の数 */
  cursor: number;
  contexts: ContextValues;
  /** 以前の interaction で保存された state を取り出す */
  readonly restore: (index: number) => JsonValue | undefined;
  /** 開発時の警告の出力先。開発時でなければ undefined */
  readonly warn: ((message: string) => void) | undefined;
  /** state の更新をキューに積む */
  readonly enqueue: (index: number, update: (previous: JsonValue) => JsonValue) => void;
}

let currentFiber: Fiber | null = null;

/**
 * コンポーネント関数を呼び出す。
 * 同期的に実行される部分（最初の await まで）だけ hook を使えるようにする。
 */
export const callComponent = (
  fiber: Fiber,
  component: FunctionComponent<object>,
  props: object,
): DisactNode | Promise<DisactNode> => {
  fiber.cursor = 0;
  currentFiber = fiber;
  try {
    return component(props);
  } finally {
    currentFiber = null;
  }
};

/**
 * 描画中のコンポーネントを返す。描画中でなければエラーにする。
 */
const useFiber = (hookName: string): Fiber => {
  if (currentFiber === null) {
    throw new DisactError(
      `${hookName} はコンポーネントの中で、最初の await より前に呼んでください`,
      [],
    );
  }
  return currentFiber;
};

/**
 * 次の hook の slot を取り出す。前回の描画と hook の種類が違えばエラーにする。
 */
const nextSlot = <K extends HookSlot["kind"]>(
  fiber: Fiber,
  kind: K,
  create: (index: number) => Extract<HookSlot, { kind: K }>,
): Extract<HookSlot, { kind: K }> => {
  const index = fiber.cursor;
  fiber.cursor += 1;
  const slot = fiber.slots[index];
  if (slot === undefined) {
    const created = create(index);
    fiber.slots[index] = created;
    return created;
  }
  if (slot.kind !== kind) {
    throw new DisactError(
      `hook の呼び出し順が前回の描画と変わりました（${index} 番目: ${slot.kind} → ${kind}）。hook は条件分岐やループの中で呼ばないでください`,
      fiber.path,
    );
  }
  // kind が一致することを上で確かめている
  return slot as Extract<HookSlot, { kind: K }>;
};

/**
 * interaction をまたいで保存される state。値は JSON として保存できるものに限る。
 */
// T に JsonValue の制約を付けると useState(0) が 0 型に推論されてしまうため、
// T は制約なしで推論させ、JSON かどうかは残りの引数の型で検査する
export const useState = <T>(
  initial: T | (() => T),
  ..._json: RequireJson<
    T,
    "useState の値は JSON として保存できる値（文字列・数値・真偽値・null・配列・オブジェクト）にしてください"
  >
): [T, SetState<T>] => {
  const fiber = useFiber("useState");
  const slot = nextSlot(fiber, "state", (index) => {
    // 以下の型アサーションは、RequireJson<T> により T が JSON の値に限られることに基づく
    const setState: SetState<T> = (update) =>
      fiber.enqueue(index, (previous) =>
        typeof update === "function"
          ? ((update as (previous: T) => T)(previous as T) as JsonValue)
          : (update as JsonValue),
      );
    const resolveInitial = (): JsonValue =>
      (typeof initial === "function" ? (initial as () => T)() : initial) as JsonValue;
    const initialValue = resolveInitial();
    // 初期値と同じ state は保存しないので、初期値は描画のたびに同じ値になる必要がある
    if (fiber.warn !== undefined && typeof initial === "function") {
      if (!jsonEqual(initialValue, resolveInitial())) {
        fiber.warn(
          `${formatPath(fiber.path)}: useState の初期値が呼び出すたびに変わります。初期値と同じ state は保存しないため、初期値は props から決まる値にしてください`,
        );
      }
    }
    // 保存した値が null の場合もあるので、undefined（保存されていない）だけを初期値に置き換える
    const restored = fiber.restore(index);
    const value = restored === undefined ? initialValue : restored;
    return { kind: "state", value, initial: initialValue, setState };
  });
  // slot には同じ位置の useState<T> が作った値と setter か、同じ位置で保存した値だけが入る
  return [slot.value as T, slot.setState as SetState<T>];
};

/**
 * deps が変わらない間、計算結果を使い回す。保存はされず、interaction ごとに計算し直す。
 */
export const useMemo = <T>(factory: () => T, deps?: readonly unknown[]): T => {
  const fiber = useFiber("useMemo");
  let fresh = false;
  const slot = nextSlot(fiber, "memo", () => {
    fresh = true;
    return { kind: "memo", deps, value: factory() };
  });
  if (!fresh && !sameDeps(slot.deps, deps)) {
    slot.deps = deps;
    slot.value = factory();
  }
  // slot には同じ位置の useMemo<T> が作った値だけが入る
  return slot.value as T;
};

/**
 * コンポーネントの位置と hook の順番から決まる、描画をまたいで変わらない ID を返す。
 */
export const useId = (): string => {
  const fiber = useFiber("useId");
  const slot = nextSlot(fiber, "memo", (index) => ({
    kind: "memo",
    deps: [],
    value: `${fiber.key}#${index}`,
  }));
  // slot には上で作った文字列だけが入る
  return slot.value as string;
};

/**
 * deps が同じかどうかを判定する。deps を省略した場合は毎回違うものとして扱う。
 */
const sameDeps = (
  a: readonly unknown[] | undefined,
  b: readonly unknown[] | undefined,
): boolean => {
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((value, i) => Object.is(value, b[i]));
};

// ---------------------------------------------------------------- Context

export interface Context<T> {
  readonly defaultValue: T;
  /** 子孫のコンポーネントに値を渡す */
  readonly Provider: FunctionComponent<{ readonly value: T; readonly children?: DisactNode }>;
}

// disact が 2 重に読み込まれても Provider を見分けられるよう、WeakMap ではなく Symbol.for のキーで Provider 自身に持たせる
const PROVIDER_CONTEXT: unique symbol = Symbol.for("disact.context");

/**
 * Context を作る。
 */
export const createContext = <T>(defaultValue: T): Context<T> => {
  const Provider = (props: { readonly value: T; readonly children?: DisactNode }): DisactNode =>
    props.children;
  Object.defineProperty(Provider, "name", { value: "Context.Provider" });
  const context: Context<T> = { defaultValue, Provider };
  Object.defineProperty(Provider, PROVIDER_CONTEXT, { value: context });
  return context;
};

/**
 * コンポーネントが Context の Provider なら、その Context を返す。
 */
export const getProviderContext = (type: FunctionComponent<never>): object | undefined => {
  if (!(PROVIDER_CONTEXT in type)) return undefined;
  const context = type[PROVIDER_CONTEXT];
  return typeof context === "object" && context !== null ? context : undefined;
};

/**
 * 一番近い Provider の値を読む。Provider が無ければ既定値を返す。
 */
export const useContext = <T>(context: Context<T>): T => {
  const fiber = useFiber("useContext");
  if (!fiber.contexts.has(context)) return context.defaultValue;
  // 値は Context<T> の Provider が value として渡したもの
  return fiber.contexts.get(context) as T;
};
