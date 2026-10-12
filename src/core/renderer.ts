import { type DisactElement, type FunctionComponent, isElement } from "./element.ts";
import { DisactError } from "./errors.ts";
import { getHostDefinition, type NodePath, type RenderedNode } from "./host.ts";
import { isMarkdown } from "./markdown.ts";

/**
 * JSX のツリーを描画し、host 要素と文字列だけのツリーにする。
 */
export function renderToTree(root: unknown): RenderedNode[] {
  const out: RenderedNode[] = [];
  renderList(root, [], "", out);
  return out;
}

/**
 * 子のリストを描画する。配列は入れ子の位置として扱い、
 * 条件付き描画で要素が消えても兄弟の位置がずれないようにする。
 */
function renderList(children: unknown, path: NodePath, prefix: string, out: RenderedNode[]): void {
  if (Array.isArray(children)) {
    const list: readonly unknown[] = children;
    list.forEach((child, index) => renderItem(child, path, prefix, index, out));
  } else {
    renderItem(children, path, prefix, 0, out);
  }
}

/**
 * 子を1つ描画する。
 */
function renderItem(
  item: unknown,
  path: NodePath,
  prefix: string,
  index: number,
  out: RenderedNode[],
): void {
  if (item === null || item === undefined || typeof item === "boolean") return;
  if (typeof item === "string" || typeof item === "number" || typeof item === "bigint") {
    out.push({ kind: "text", value: String(item), markdown: false });
    return;
  }
  if (isMarkdown(item)) {
    out.push({ kind: "text", value: item.value, markdown: true });
    return;
  }
  if (Array.isArray(item)) {
    renderList(item, path, `${prefix}${index}.`, out);
    return;
  }
  if (isElement(item)) {
    const id = item.key === null ? `${prefix}${index}` : `${prefix}k:${item.key}`;
    renderElement(item, [...path, { name: componentName(item), id }], out);
    return;
  }
  throw new DisactError(`描画できない値です: ${describe(item)}`, path);
}

/**
 * 要素を描画する。
 */
function renderElement(element: DisactElement, path: NodePath, out: RenderedNode[]): void {
  const definition = getHostDefinition(element.type);
  if (definition !== undefined) {
    const children: RenderedNode[] = [];
    renderList(propOf(element, "children"), path, "", children);
    const slots: Record<string, RenderedNode[]> = {};
    for (const name of definition.slots ?? []) {
      const slot: RenderedNode[] = [];
      renderList(propOf(element, name), [...path, { name: `@${name}`, id: `@${name}` }], "", slot);
      slots[name] = slot;
    }
    out.push({ kind: "host", definition, props: element.props, children, slots, path });
    return;
  }

  // 要素の型は props の型を消して保持しているため、ここで呼び出し可能な型に戻す
  const component = element.type as FunctionComponent<object>;
  const result = component(element.props);
  if (result instanceof Promise) {
    throw new DisactError("非同期コンポーネントはまだサポートされていません", path);
  }
  renderList(result, path, "", out);
}

/**
 * props の値を取り出す。
 */
function propOf(element: DisactElement, name: string): unknown {
  return name in element.props ? Reflect.get(element.props, name) : undefined;
}

/**
 * エラーメッセージ用のコンポーネント名を返す。
 */
function componentName(element: DisactElement): string {
  return getHostDefinition(element.type)?.name ?? (element.type.name || "Anonymous");
}

/**
 * エラーメッセージ用に値の種類を表す。
 */
function describe(value: unknown): string {
  if (typeof value === "function") return "関数";
  if (typeof value === "symbol") return "symbol";
  return Object.prototype.toString.call(value);
}
