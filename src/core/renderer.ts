import {
  type DisactElement,
  type FunctionComponent,
  isElement,
  isStaticChildren,
  type Key,
} from "./element.ts";
import { isErrorBoundary } from "./boundary.ts";
import { isSuspense } from "./suspense.ts";
import { DisactError, formatPath } from "./errors.ts";
import { callComponent, type ContextValues, type Fiber, getProviderContext } from "./hooks.ts";
import { getHostDefinition, type NodePath, type RenderedNode, type SuspenseNode } from "./host.ts";
import { jsonEqual, type JsonValue } from "./json.ts";
import { isMarkdown } from "./markdown.ts";

/** 保存する state。コンポーネントの位置ごとに、hook の番号と値を持つ */
export type StateSnapshot = Readonly<Record<string, Readonly<Record<string, JsonValue>>>>;

export interface RendererOptions {
  /** 以前の interaction で保存した state */
  readonly state?: StateSnapshot;
  /** 開発時のチェック（key の警告など）を有効にする */
  readonly dev?: boolean;
  /** 開発時の警告の出力先。省略時は console.warn */
  readonly onWarning?: (message: string) => void;
  /** render 中の state 更新で描画し直す回数の上限。省略時は 25 */
  readonly maxRenderPasses?: number;
  /** 現在時刻（ミリ秒）。テストで差し替える */
  readonly now?: () => number;
}

export interface RenderOptions {
  /**
   * 描画の目的。省略時は "respond"
   * - "respond": 応答に使う。Suspense の中身が deadline に間に合わなければ fallback を描画する
   * - "lookup": handler を探すのに使う。Suspense は fallback も描画し、中身が deadline に
   *   間に合えば中身も入れる。間に合わなかった中身は pending() で待てる
   */
  readonly mode?: "respond" | "lookup";
  /** Suspense の中身を待つ期限（now() と同じ基準のミリ秒）。省略時は中身ができるまで待つ */
  readonly deadline?: number;
}

/** 期限に間に合わず、fallback を表示している Suspense */
export interface PendingSuspense {
  readonly node: SuspenseNode;
  /** 中身の描画が終わったら解決する。失敗しても reject せず、status で分かる */
  readonly settled: Promise<void>;
  readonly status: () =>
    | { readonly kind: "pending" }
    | { readonly kind: "done" }
    | { readonly kind: "failed"; readonly error: unknown };
}

interface QueuedUpdate {
  readonly fiberKey: string;
  readonly index: number;
  readonly update: (previous: JsonValue) => JsonValue;
}

const DEFAULT_MAX_RENDER_PASSES = 25;

/**
 * 1 回の描画の状態。
 * 期限に間に合わなかった Suspense の中身は render が返った後も描画を続けるので、
 * ほかの描画の状態に混ざらないよう描画ごとに分ける。
 */
interface Pass {
  readonly options: RenderOptions;
  /** この描画で使われたコンポーネントの位置 */
  readonly visited: Set<string>;
  /** この描画で期限に間に合わなかった Suspense */
  readonly pending: { readonly suspense: PendingSuspense; readonly prefix: string }[];
  /** 後の描画が始まったか。古い描画の続きの結果は使われない */
  superseded: boolean;
}

/**
 * 描画の状態を作る。
 */
const createPass = (options: RenderOptions): Pass => ({
  options,
  visited: new Set(),
  pending: [],
  superseded: false,
});

/**
 * key の位置が、描画が終わっていない Suspense の中身の中にあるか判定する。
 */
const isInPending = (pass: Pass, key: string): boolean =>
  pass.pending.some(({ prefix }) => key === prefix || key.startsWith(`${prefix}/`));

/**
 * JSX のツリーを描画し、host 要素と文字列だけのツリーにする。
 * hook の state を描画をまたいで保持するので、1 回の interaction につき 1 つ作る。
 */
export interface Renderer {
  /** 適用されていない state の更新があるか */
  readonly hasPendingUpdates: () => boolean;
  /**
   * キューにある更新を適用してから描画する。
   * 描画中に state が更新されたら、変化がなくなるまで描画し直す。
   */
  readonly render: (root: unknown, options?: RenderOptions) => Promise<RenderedNode[]>;
  /** 現在の state を保存用の形で返す。state を持たないコンポーネントは含めない */
  readonly snapshot: () => StateSnapshot;
  /** 最後の描画で期限に間に合わなかった Suspense（中身の中で新たに間に合わなかったものも含む） */
  readonly pending: () => readonly PendingSuspense[];
}

/**
 * Renderer を作る。
 */
export const createRenderer = (options: RendererOptions = {}): Renderer => {
  const fibers = new Map<string, Fiber>();
  /** まだ復元に使える保存済み state。一度アンマウントされた位置のものは消す */
  const restorable = new Map(Object.entries(options.state ?? {}));
  let queue: QueuedUpdate[] = [];
  /** 最後に始めた描画 */
  let current = createPass({});
  const now = options.now ?? (() => Date.now());
  const warn = options.onWarning ?? ((message: string) => console.warn(message));

  /**
   * キューにある更新を適用する。値が変わったものがあれば true を返す。
   */
  const applyQueue = (): boolean => {
    const updates = queue;
    queue = [];
    let changed = false;
    for (const { fiberKey, index, update } of updates) {
      const slot = fibers.get(fiberKey)?.slots[index];
      // アンマウント済みのコンポーネントへの更新は捨てる
      if (slot?.kind !== "state") continue;
      const next = update(slot.value);
      if (!Object.is(next, slot.value)) {
        slot.value = next;
        changed = true;
      }
    }
    return changed;
  };

  /**
   * 描画で使われなかったコンポーネントの state を捨てる。
   * 描画が終わっていない Suspense の中身にあるものは、この後描画されうるので残す。
   */
  const unmountUnvisited = (pass: Pass): void => {
    for (const key of fibers.keys()) {
      if (!pass.visited.has(key) && !isInPending(pass, key)) {
        fibers.delete(key);
        restorable.delete(key);
      }
    }
  };

  /**
   * 位置とその下にあるコンポーネントの state を捨てる。
   */
  const unmountUnder = (path: NodePath): void => {
    const prefix = path.map((segment) => segment.id).join("/");
    for (const key of fibers.keys()) {
      if (key === prefix || key.startsWith(`${prefix}/`)) fibers.delete(key);
    }
  };

  /**
   * 位置に対応する Fiber を取り出す。無ければ作る。
   */
  const fiberFor = (
    path: NodePath,
    type: FunctionComponent<never>,
    contexts: ContextValues,
    pass: Pass,
  ): Fiber => {
    const key = path.map((segment) => segment.id).join("/");
    if (pass.superseded) {
      // 古い描画の続きは結果を使わないので、state を残さないよう使い捨ての Fiber で描画する
      const restored = restorable.get(key);
      return {
        key,
        path,
        type,
        slots: [],
        cursor: 0,
        contexts,
        restore: (index) => restored?.[index],
        warn: undefined,
        enqueue: () => {},
      };
    }
    pass.visited.add(key);
    const existing = fibers.get(key);
    if (existing !== undefined && existing.type === type) {
      existing.contexts = contexts;
      return existing;
    }

    // 同じ位置でもコンポーネントが変わったら、state は引き継がない
    const restored = existing === undefined ? restorable.get(key) : undefined;
    restorable.delete(key);
    const fiber: Fiber = {
      key,
      path,
      type,
      slots: [],
      cursor: 0,
      contexts,
      restore: (index) => restored?.[index],
      warn: options.dev === true ? warn : undefined,
      enqueue: (index, update) => queue.push({ fiberKey: key, index, update }),
    };
    fibers.set(key, fiber);
    return fiber;
  };

  /**
   * 子のリストを描画する。兄弟は並列に描画し、結果の順序は保つ。
   * 配列は入れ子の位置として扱い、条件付き描画で要素が消えても兄弟の位置がずれないようにする。
   */
  const renderList = async (
    children: unknown,
    path: NodePath,
    prefix: string,
    contexts: ContextValues,
    dynamic: boolean,
    pass: Pass,
  ): Promise<RenderedNode[]> => {
    if (!Array.isArray(children)) {
      return renderItem(children, path, prefix, 0, contexts, pass);
    }
    const list: readonly unknown[] = children;
    checkKeys(list, path, dynamic || !isStaticChildren(list), options);
    const parts = await settleAll(
      list.map((child, index) => renderItem(child, path, prefix, index, contexts, pass)),
    );
    return parts.flat();
  };

  /**
   * 子を 1 つ描画する。
   */
  const renderItem = async (
    item: unknown,
    path: NodePath,
    prefix: string,
    index: number,
    contexts: ContextValues,
    pass: Pass,
  ): Promise<RenderedNode[]> => {
    if (item === null || item === undefined || typeof item === "boolean") return [];
    if (typeof item === "string" || typeof item === "number" || typeof item === "bigint") {
      return [{ kind: "text", value: String(item), markdown: false }];
    }
    if (isMarkdown(item)) {
      return [{ kind: "text", value: item.value, markdown: true }];
    }
    if (Array.isArray(item)) {
      // 子の中に書いた配列（{items.map(...)}）は要素数が変わりうる
      return renderList(item, path, `${prefix}${index}.`, contexts, true, pass);
    }
    if (isElement(item)) {
      const id = item.key === null ? `${prefix}${index}` : `${prefix}k:${keyId(item.key)}`;
      return renderElement(item, [...path, { name: componentName(item), id }], contexts, pass);
    }
    throw new DisactError(`描画できない値です: ${describe(item)}`, path);
  };

  /**
   * Suspense を描画する。中身と fallback は別の位置として描画する。
   */
  const renderSuspense = async (
    element: DisactElement,
    path: NodePath,
    contexts: ContextValues,
    pass: Pass,
  ): Promise<RenderedNode[]> => {
    const contentPath: NodePath = [...path, { name: "$content", id: "$content" }];
    const fallbackPath: NodePath = [...path, { name: "$fallback", id: "$fallback" }];
    const content = renderList(propOf(element, "children"), contentPath, "", contexts, false, pass);
    const renderFallback = () =>
      renderList(propOf(element, "fallback"), fallbackPath, "", contexts, false, pass);
    // lookup では、fallback に置いたボタンも探せるよう常に fallback を描画する
    const lookup = pass.options.mode === "lookup";

    const timeout = propOf(element, "timeout");
    const limits = [
      pass.options.deadline,
      typeof timeout === "number" ? now() + timeout : undefined,
    ].filter((deadline) => deadline !== undefined);
    const raced =
      limits.length === 0
        ? { done: true as const, value: await content }
        : await raceDeadline(content, Math.min(...limits) - now());
    if (raced.done && !lookup) return raced.value;

    const node: SuspenseNode = {
      kind: "suspense",
      path,
      fallback: await renderFallback(),
      content: raced.done ? raced.value : undefined,
    };
    if (raced.done) return [node];

    let status: ReturnType<PendingSuspense["status"]> = { kind: "pending" };
    const settled = content.then(
      (resolved) => {
        node.content = resolved;
        status = { kind: "done" };
        // 中身ができたら fallback は表示から消えるので、その中の state を捨てる（差し替えで保存しない。
        // 次に fallback を出すときは初期値から始まる）
        if (!pass.superseded) unmountUnder(fallbackPath);
      },
      (error: unknown) => {
        status = { kind: "failed", error };
      },
    );
    pass.pending.push({
      suspense: { node, settled, status: () => status },
      prefix: contentPath.map((segment) => segment.id).join("/"),
    });
    return [node];
  };

  /**
   * ErrorBoundary を描画する。子の描画で例外が起きたら fallback を描画する。
   * 子と fallback は別の位置として描画し、state が混ざらないようにする。
   */
  const renderBoundary = async (
    element: DisactElement,
    path: NodePath,
    contexts: ContextValues,
    pass: Pass,
  ): Promise<RenderedNode[]> => {
    const contentPath: NodePath = [...path, { name: "$content", id: "$content" }];
    try {
      return await renderList(propOf(element, "children"), contentPath, "", contexts, false, pass);
    } catch (error) {
      // 失敗した子は描画しなかったものとして扱い、その state は保存しない
      const prefix = contentPath.map((segment) => segment.id).join("/");
      for (const key of pass.visited) {
        if (key === prefix || key.startsWith(`${prefix}/`)) pass.visited.delete(key);
      }
      const onError = propOf(element, "onError");
      if (typeof onError === "function") onError(error);
      const fallback = propOf(element, "fallback");
      // fallback は ErrorBoundaryProps の型で、要素か例外を受け取る関数に限られている
      const node =
        typeof fallback === "function" ? (fallback as (e: unknown) => unknown)(error) : fallback;
      return renderList(
        node,
        [...path, { name: "$fallback", id: "$fallback" }],
        "",
        contexts,
        false,
        pass,
      );
    }
  };

  /**
   * 要素を描画する。
   */
  const renderElement = async (
    element: DisactElement,
    path: NodePath,
    contexts: ContextValues,
    pass: Pass,
  ): Promise<RenderedNode[]> => {
    const definition = getHostDefinition(element.type);
    if (definition !== undefined) {
      const slotNames = definition.slots ?? [];
      const [children, ...slotTrees] = await settleAll([
        renderList(propOf(element, "children"), path, "", contexts, false, pass),
        ...slotNames.map((name) =>
          renderList(
            propOf(element, name),
            [...path, { name: `@${name}`, id: `@${name}` }],
            "",
            contexts,
            false,
            pass,
          ),
        ),
      ]);
      const slots = Object.fromEntries(slotNames.map((name, i) => [name, slotTrees[i] ?? []]));
      return [{ kind: "host", definition, props: element.props, children, slots, path }];
    }

    if (isErrorBoundary(element.type)) return renderBoundary(element, path, contexts, pass);
    if (isSuspense(element.type)) return renderSuspense(element, path, contexts, pass);

    const fiber = fiberFor(path, element.type, contexts, pass);
    const hookCountBefore = fiber.slots.length;
    // 要素の型は props の型を消して保持しているため、ここで呼び出し可能な型に戻す
    const component = element.type as FunctionComponent<object>;
    const result = callComponent(fiber, component, element.props);
    if (hookCountBefore > 0 && fiber.cursor !== hookCountBefore) {
      throw new DisactError(
        `hook の数が前回の描画と変わりました（${hookCountBefore} → ${fiber.cursor}）。hook は条件分岐やループの中で呼ばないでください`,
        path,
      );
    }

    const context = getProviderContext(element.type);
    const childContexts =
      context === undefined ? contexts : new Map(contexts).set(context, propOf(element, "value"));
    return renderList(await result, path, "", childContexts, false, pass);
  };

  return {
    hasPendingUpdates: () => queue.length > 0,

    render: async (root, renderOptions = {}) => {
      const maxPasses = options.maxRenderPasses ?? DEFAULT_MAX_RENDER_PASSES;
      applyQueue();
      for (let count = 0; count < maxPasses; count++) {
        current.superseded = true;
        const pass = createPass(renderOptions);
        current = pass;
        const tree = await renderList(root, [], "", new Map(), false, pass);
        if (!applyQueue()) {
          unmountUnvisited(pass);
          return tree;
        }
      }
      throw new DisactError(
        `描画中の state 更新が ${maxPasses} 回描画し直しても収束しません。render 中に毎回違う値で setState していないか確認してください`,
        [],
      );
    },

    snapshot: () => {
      const result: Record<string, Record<string, JsonValue>> = {};
      for (const [key, fiber] of fibers) {
        const states: Record<string, JsonValue> = {};
        fiber.slots.forEach((slot, index) => {
          // 初期値と同じ state は、復元時に初期値から作り直せるので保存しない
          if (slot.kind === "state" && !jsonEqual(slot.value, slot.initial)) {
            states[index] = slot.value;
          }
        });
        if (Object.keys(states).length > 0) result[key] = states;
      }
      // 描画が終わっていない Suspense の中身は、まだ state を復元していないので、保存済みの値を引き継ぐ
      for (const [key, states] of restorable) {
        if (result[key] !== undefined) continue;
        if (isInPending(current, key)) result[key] = states;
      }
      return result;
    },

    pending: () => current.pending.map(({ suspense }) => suspense),
  };
};

/**
 * 兄弟の key を検証する。重複はエラー、動的な配列で key が無ければ開発時に警告する。
 */
const checkKeys = (
  list: readonly unknown[],
  path: NodePath,
  dynamic: boolean,
  options: RendererOptions,
): void => {
  // 位置では key を文字列にするので、1 と "1" も同じ key として扱う
  const seen = new Set<string>();
  let missing = false;
  for (const item of list) {
    if (!isElement(item)) continue;
    if (item.key === null) {
      missing = true;
      continue;
    }
    const id = keyId(item.key);
    if (seen.has(id)) {
      throw new DisactError(`兄弟の要素で key が重複しています: ${item.key}`, path);
    }
    seen.add(id);
  }
  if (dynamic && missing && options.dev === true) {
    const warn = options.onWarning ?? ((message: string) => console.warn(message));
    const location = path.length > 0 ? `${formatPath(path)}: ` : "";
    warn(
      `${location}配列で描画する要素には key を指定してください。key が無いと、要素の増減で別の要素の state や handler と取り違えるおそれがあります`,
    );
  }
};

/**
 * 位置の 1 段に入れる key の文字列。位置は "/" で区切るので、key の "/" をエスケープして
 * 別の要素の位置（key "a" の子の "k:b" と key "a/k:b" など）と重ならないようにする
 */
const keyId = (key: Key): string => String(key).replaceAll("%", "%25").replaceAll("/", "%2F");

/**
 * Promise が ms ミリ秒以内に解決すればその値を返す。間に合わなければ done: false を返す。
 * 間に合わなかった場合も、元の Promise はそのまま進む。
 */
const raceDeadline = async <T>(
  promise: Promise<T>,
  ms: number,
): Promise<{ readonly done: true; readonly value: T } | { readonly done: false }> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ readonly done: false }>((resolve) => {
    timer = setTimeout(() => resolve({ done: false }), Math.max(ms, 0));
  });
  const wrapped = promise.then((value) => ({ done: true, value }) as const);
  // 期限を過ぎた後に失敗しても未処理の reject にならないようにする（失敗は呼び出し側が元の Promise で扱う）
  wrapped.catch(() => {});
  try {
    return await Promise.race([wrapped, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * すべての Promise の完了を待ってから、結果を返す。失敗したものがあれば最初の例外を投げる。
 * Promise.all は最初の失敗ですぐに返るが、それだと ErrorBoundary で fallback に切り替えた後も
 * 兄弟の描画が続き、表示しない子の state が残ってしまうため、すべての完了を待つ。
 */
const settleAll = async <T>(promises: readonly Promise<T>[]): Promise<T[]> => {
  const results = await Promise.allSettled(promises);
  const rejected = results.find((result) => result.status === "rejected");
  if (rejected !== undefined) throw rejected.reason;
  return results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
};

/**
 * 描画して、host 要素と文字列だけのツリーを返す。state を引き継がない単発の描画用。
 */
export const renderToTree = async (
  root: unknown,
  options?: RendererOptions,
): Promise<RenderedNode[]> => {
  return createRenderer(options).render(root);
};

/**
 * props の値を取り出す。
 */
const propOf = (element: DisactElement, name: string): unknown => {
  return name in element.props ? Reflect.get(element.props, name) : undefined;
};

/**
 * エラーメッセージ用のコンポーネント名を返す。
 */
const componentName = (element: DisactElement): string => {
  return getHostDefinition(element.type)?.name ?? (element.type.name || "Anonymous");
};

/**
 * エラーメッセージ用に値の種類を表す。
 */
const describe = (value: unknown): string => {
  if (typeof value === "function") return "関数";
  if (typeof value === "symbol") return "symbol";
  return Object.prototype.toString.call(value);
};
