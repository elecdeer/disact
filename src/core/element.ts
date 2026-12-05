import type { MarkdownString } from "./markdown.ts";

/** JSX 要素であることを示す識別子 */
export const ELEMENT_TYPE: unique symbol = Symbol.for("disact.element");

export type Key = string | number;

/**
 * JSX の子として置ける値。
 * boolean / null / undefined は何も描画しない（条件付き描画用）。
 */
export type DisactNode =
  | DisactElement
  | MarkdownString
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | readonly DisactNode[];

/** 関数コンポーネント。async にしてもよい。 */
export type FunctionComponent<P> = (props: P) => DisactNode | Promise<DisactNode>;

/** JSX 式の評価結果 */
export interface DisactElement {
  readonly $$typeof: typeof ELEMENT_TYPE;
  // 要素の種類ごとに props の型が異なるため、ここでは型を消して保持する
  readonly type: FunctionComponent<never>;
  readonly props: object;
  readonly key: Key | null;
}

/**
 * 値が JSX 要素かどうかを判定する。
 */
export const isElement = (value: unknown): value is DisactElement => {
  return (
    typeof value === "object" &&
    value !== null &&
    "$$typeof" in value &&
    value.$$typeof === ELEMENT_TYPE
  );
};

/**
 * JSX 要素を作る。jsx-runtime と host コンポーネントの直接呼び出しから使う。
 */
export const createElement = (
  type: FunctionComponent<never>,
  props: object,
  key: Key | null | undefined,
): DisactElement => {
  return { $$typeof: ELEMENT_TYPE, type, props, key: key ?? null };
};

const staticChildren = new WeakSet<readonly unknown[]>();

/**
 * JSX に直接並べて書いた子の配列に印を付ける。
 * この配列は要素の数や順序が変わらないので、key が無くても警告しない。
 */
export const markStaticChildren = (props: object): void => {
  if ("children" in props && Array.isArray(props.children)) {
    staticChildren.add(props.children);
  }
};

/**
 * 配列が JSX に直接並べて書いた子かどうかを判定する。
 */
export const isStaticChildren = (children: readonly unknown[]): boolean => {
  return staticChildren.has(children);
};

/**
 * 複数の子をまとめる。描画結果には何も残さない。
 */
export const Fragment = (props: { children?: DisactNode }): DisactNode => {
  return props.children;
};
