import {
  type DisactElement,
  type FunctionComponent,
  isElement,
  isStaticChildren,
  type Key,
} from "./element.ts";
import { isErrorBoundary } from "./boundary.ts";
import { DisactError, formatPath } from "./errors.ts";
import { callComponent, type ContextValues, type Fiber, getProviderContext } from "./hooks.ts";
import { getHostDefinition, type NodePath, type RenderedNode } from "./host.ts";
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
}

interface QueuedUpdate {
  readonly fiberKey: string;
  readonly index: number;
  readonly update: (previous: JsonValue) => JsonValue;
}

const DEFAULT_MAX_RENDER_PASSES = 25;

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
  readonly render: (root: unknown) => Promise<RenderedNode[]>;
  /** 現在の state を保存用の形で返す。state を持たないコンポーネントは含めない */
  readonly snapshot: () => StateSnapshot;
}

/**
 * Renderer を作る。
 */
export const createRenderer = (options: RendererOptions = {}): Renderer => {
  const fibers = new Map<string, Fiber>();
  /** まだ復元に使える保存済み state。一度アンマウントされた位置のものは消す */
  const restorable = new Map(Object.entries(options.state ?? {}));
  let queue: QueuedUpdate[] = [];
  let visited = new Set<string>();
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
   * 最後の描画で使われなかったコンポーネントの state を捨てる。
   */
  const unmountUnvisited = (): void => {
    for (const key of fibers.keys()) {
      if (!visited.has(key)) {
        fibers.delete(key);
        restorable.delete(key);
      }
    }
  };

  /**
   * 位置に対応する Fiber を取り出す。無ければ作る。
   */
  const fiberFor = (
    path: NodePath,
    type: FunctionComponent<never>,
    contexts: ContextValues,
  ): Fiber => {
    const key = path.map((segment) => segment.id).join("/");
    visited.add(key);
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
  ): Promise<RenderedNode[]> => {
    if (!Array.isArray(children)) {
      return renderItem(children, path, prefix, 0, contexts);
    }
    const list: readonly unknown[] = children;
    checkKeys(list, path, dynamic || !isStaticChildren(list), options);
    const parts = await settleAll(
      list.map((child, index) => renderItem(child, path, prefix, index, contexts)),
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
      return renderList(item, path, `${prefix}${index}.`, contexts, true);
    }
    if (isElement(item)) {
      const id = item.key === null ? `${prefix}${index}` : `${prefix}k:${item.key}`;
      return renderElement(item, [...path, { name: componentName(item), id }], contexts);
    }
    throw new DisactError(`描画できない値です: ${describe(item)}`, path);
  };

  /**
   * ErrorBoundary を描画する。子の描画で例外が起きたら fallback を描画する。
   * 子と fallback は別の位置として描画し、state が混ざらないようにする。
   */
  const renderBoundary = async (
    element: DisactElement,
    path: NodePath,
    contexts: ContextValues,
  ): Promise<RenderedNode[]> => {
    const contentPath: NodePath = [...path, { name: "$content", id: "$content" }];
    try {
      return await renderList(propOf(element, "children"), contentPath, "", contexts, false);
    } catch (error) {
      // 失敗した子は描画しなかったものとして扱い、その state は保存しない
      const prefix = contentPath.map((segment) => segment.id).join("/");
      for (const key of visited) {
        if (key === prefix || key.startsWith(`${prefix}/`)) visited.delete(key);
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
  ): Promise<RenderedNode[]> => {
    const definition = getHostDefinition(element.type);
    if (definition !== undefined) {
      const slotNames = definition.slots ?? [];
      const [children, ...slotTrees] = await settleAll([
        renderList(propOf(element, "children"), path, "", contexts, false),
        ...slotNames.map((name) =>
          renderList(
            propOf(element, name),
            [...path, { name: `@${name}`, id: `@${name}` }],
            "",
            contexts,
            false,
          ),
        ),
      ]);
      const slots = Object.fromEntries(slotNames.map((name, i) => [name, slotTrees[i] ?? []]));
      return [{ kind: "host", definition, props: element.props, children, slots, path }];
    }

    if (isErrorBoundary(element.type)) return renderBoundary(element, path, contexts);

    const fiber = fiberFor(path, element.type, contexts);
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
    return renderList(await result, path, "", childContexts, false);
  };

  return {
    hasPendingUpdates: () => queue.length > 0,

    render: async (root) => {
      const maxPasses = options.maxRenderPasses ?? DEFAULT_MAX_RENDER_PASSES;
      applyQueue();
      for (let pass = 0; pass < maxPasses; pass++) {
        visited = new Set();
        const tree = await renderList(root, [], "", new Map(), false);
        if (!applyQueue()) {
          unmountUnvisited();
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
      return result;
    },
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
  const seen = new Set<Key>();
  let missing = false;
  for (const item of list) {
    if (!isElement(item)) continue;
    if (item.key === null) {
      missing = true;
      continue;
    }
    if (seen.has(item.key)) {
      throw new DisactError(`兄弟の要素で key が重複しています: ${item.key}`, path);
    }
    seen.add(item.key);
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
