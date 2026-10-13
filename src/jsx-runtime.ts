import { type IntrinsicElementName, intrinsicElements } from "./core/components/format.ts";
import {
  createElement,
  type DisactElement,
  type DisactNode,
  Fragment,
  type FunctionComponent,
  type Key,
  markStaticChildren,
} from "./core/element.ts";

export { Fragment };

/** JSX のタグに書ける値。小文字のタグは書式（<b> など）の名前 */
export type ElementTypeOrTag = FunctionComponent<never> | string;

/**
 * 小文字のタグ（<b> など）を、対応するコンポーネントに置き換える。
 */
export const resolveElementType = (type: ElementTypeOrTag): FunctionComponent<never> => {
  if (typeof type !== "string") return type;
  if (!Object.hasOwn(intrinsicElements, type)) {
    throw new TypeError(
      `<${type}> は使えません。小文字のタグで書けるのは ${Object.keys(intrinsicElements).join("・")} だけです`,
    );
  }
  // hasOwn で確かめたキーなので、intrinsicElements のどれか
  return intrinsicElements[type as IntrinsicElementName];
};

/**
 * JSX の変換結果から呼ばれ、子が 1 つ以下の要素を作る。
 */
export const jsx = (type: ElementTypeOrTag, props: object, key?: Key | null): DisactElement => {
  return createElement(resolveElementType(type), props, key);
};

/**
 * JSX の変換結果から呼ばれ、子を複数並べて書いた要素を作る。
 */
export const jsxs = (type: ElementTypeOrTag, props: object, key?: Key | null): DisactElement => {
  markStaticChildren(props);
  return createElement(resolveElementType(type), props, key);
};

/** 小文字のタグごとの props */
type IntrinsicElementProps = {
  [K in IntrinsicElementName]: Parameters<(typeof intrinsicElements)[K]>[0];
};

export declare namespace JSX {
  type Element = DisactElement;
  /** JSX のタグに使える値。async コンポーネントと、書式の小文字のタグも許す */
  type ElementType = FunctionComponent<never> | IntrinsicElementName;
  /** 小文字のタグで書ける書式（<b>・<ul> など） */
  interface IntrinsicElements extends IntrinsicElementProps {}
  interface ElementChildrenAttribute {
    children: DisactNode;
  }
  interface IntrinsicAttributes {
    key?: Key | null;
  }
}
