import {
  type DisactElement,
  type FunctionComponent,
  isElement,
  isStaticChildren,
  type Key,
} from "./element.ts";
import { DisactError, formatPath } from "./errors.ts";
import { callComponent, type ContextValues, type Fiber, getProviderContext } from "./hooks.ts";
import { getHostDefinition, type NodePath, type RenderedNode } from "./host.ts";
import type { JsonValue } from "./json.ts";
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
export class Renderer {
  readonly #options: RendererOptions;
  readonly #fibers = new Map<string, Fiber>();
  /** まだ復元に使える保存済み state。一度アンマウントされた位置のものは消す */
  readonly #restorable: Map<string, Readonly<Record<string, JsonValue>>>;
  #queue: QueuedUpdate[] = [];
  #visited = new Set<string>();

  constructor(options: RendererOptions = {}) {
    this.#options = options;
    this.#restorable = new Map(Object.entries(options.state ?? {}));
  }

  /** 適用されていない state の更新があるか */
  get hasPendingUpdates(): boolean {
    return this.#queue.length > 0;
  }

  /**
   * キューにある更新を適用してから描画する。
   * 描画中に state が更新されたら、変化がなくなるまで描画し直す。
   */
  async render(root: unknown): Promise<RenderedNode[]> {
    const maxPasses = this.#options.maxRenderPasses ?? DEFAULT_MAX_RENDER_PASSES;
    this.#applyQueue();
    for (let pass = 0; pass < maxPasses; pass++) {
      this.#visited = new Set();
      const tree = await this.#renderList(root, [], "", new Map(), false);
      if (!this.#applyQueue()) {
        this.#unmountUnvisited();
        return tree;
      }
    }
    throw new DisactError(
      `描画中の state 更新が ${maxPasses} 回描画し直しても収束しません。render 中に毎回違う値で setState していないか確認してください`,
      [],
    );
  }

  /**
   * 現在の state を保存用の形で返す。state を持たないコンポーネントは含めない。
   */
  snapshot(): StateSnapshot {
    const result: Record<string, Record<string, JsonValue>> = {};
    for (const [key, fiber] of this.#fibers) {
      const states: Record<string, JsonValue> = {};
      fiber.slots.forEach((slot, index) => {
        if (slot.kind === "state") states[index] = slot.value;
      });
      if (Object.keys(states).length > 0) result[key] = states;
    }
    return result;
  }

  /**
   * キューにある更新を適用する。値が変わったものがあれば true を返す。
   */
  #applyQueue(): boolean {
    const queue = this.#queue;
    this.#queue = [];
    let changed = false;
    for (const { fiberKey, index, update } of queue) {
      const slot = this.#fibers.get(fiberKey)?.slots[index];
      // アンマウント済みのコンポーネントへの更新は捨てる
      if (slot?.kind !== "state") continue;
      const next = update(slot.value);
      if (!Object.is(next, slot.value)) {
        slot.value = next;
        changed = true;
      }
    }
    return changed;
  }

  /**
   * 最後の描画で使われなかったコンポーネントの state を捨てる。
   */
  #unmountUnvisited(): void {
    for (const key of this.#fibers.keys()) {
      if (!this.#visited.has(key)) {
        this.#fibers.delete(key);
        this.#restorable.delete(key);
      }
    }
  }

  /**
   * 子のリストを描画する。兄弟は並列に描画し、結果の順序は保つ。
   * 配列は入れ子の位置として扱い、条件付き描画で要素が消えても兄弟の位置がずれないようにする。
   */
  async #renderList(
    children: unknown,
    path: NodePath,
    prefix: string,
    contexts: ContextValues,
    dynamic: boolean,
  ): Promise<RenderedNode[]> {
    if (!Array.isArray(children)) {
      return this.#renderItem(children, path, prefix, 0, contexts);
    }
    const list: readonly unknown[] = children;
    this.#checkKeys(list, path, dynamic || !isStaticChildren(list));
    const parts = await Promise.all(
      list.map((child, index) => this.#renderItem(child, path, prefix, index, contexts)),
    );
    return parts.flat();
  }

  /**
   * 子を 1 つ描画する。
   */
  async #renderItem(
    item: unknown,
    path: NodePath,
    prefix: string,
    index: number,
    contexts: ContextValues,
  ): Promise<RenderedNode[]> {
    if (item === null || item === undefined || typeof item === "boolean") return [];
    if (typeof item === "string" || typeof item === "number" || typeof item === "bigint") {
      return [{ kind: "text", value: String(item), markdown: false }];
    }
    if (isMarkdown(item)) {
      return [{ kind: "text", value: item.value, markdown: true }];
    }
    if (Array.isArray(item)) {
      // 子の中に書いた配列（{items.map(...)}）は要素数が変わりうる
      return this.#renderList(item, path, `${prefix}${index}.`, contexts, true);
    }
    if (isElement(item)) {
      const id = item.key === null ? `${prefix}${index}` : `${prefix}k:${item.key}`;
      return this.#renderElement(item, [...path, { name: componentName(item), id }], contexts);
    }
    throw new DisactError(`描画できない値です: ${describe(item)}`, path);
  }

  /**
   * 要素を描画する。
   */
  async #renderElement(
    element: DisactElement,
    path: NodePath,
    contexts: ContextValues,
  ): Promise<RenderedNode[]> {
    const definition = getHostDefinition(element.type);
    if (definition !== undefined) {
      const slotNames = definition.slots ?? [];
      const [children, ...slotTrees] = await Promise.all([
        this.#renderList(propOf(element, "children"), path, "", contexts, false),
        ...slotNames.map((name) =>
          this.#renderList(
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

    const fiber = this.#fiberFor(path, element.type, contexts);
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
    return this.#renderList(await result, path, "", childContexts, false);
  }

  /**
   * 位置に対応する Fiber を取り出す。無ければ作る。
   */
  #fiberFor(path: NodePath, type: FunctionComponent<never>, contexts: ContextValues): Fiber {
    const key = path.map((segment) => segment.id).join("/");
    this.#visited.add(key);
    const existing = this.#fibers.get(key);
    if (existing !== undefined && existing.type === type) {
      existing.contexts = contexts;
      return existing;
    }

    // 同じ位置でもコンポーネントが変わったら、state は引き継がない
    const restored = existing === undefined ? this.#restorable.get(key) : undefined;
    this.#restorable.delete(key);
    const fiber: Fiber = {
      key,
      path,
      type,
      slots: [],
      cursor: 0,
      contexts,
      restore: (index) => restored?.[index],
      enqueue: (index, update) => this.#queue.push({ fiberKey: key, index, update }),
    };
    this.#fibers.set(key, fiber);
    return fiber;
  }

  /**
   * 兄弟の key を検証する。重複はエラー、動的な配列で key が無ければ開発時に警告する。
   */
  #checkKeys(list: readonly unknown[], path: NodePath, dynamic: boolean): void {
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
    if (dynamic && missing && this.#options.dev === true) {
      const warn = this.#options.onWarning ?? ((message: string) => console.warn(message));
      const location = path.length > 0 ? `${formatPath(path)}: ` : "";
      warn(
        `${location}配列で描画する要素には key を指定してください。key が無いと、要素の増減で別の要素の state や handler と取り違えるおそれがあります`,
      );
    }
  }
}

/**
 * 描画して、host 要素と文字列だけのツリーを返す。state を引き継がない単発の描画用。
 */
export const renderToTree = async (
  root: unknown,
  options?: RendererOptions,
): Promise<RenderedNode[]> => {
  return new Renderer(options).render(root);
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
