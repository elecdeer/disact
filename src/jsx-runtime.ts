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

/**
 * JSX の変換結果から呼ばれ、子が 1 つ以下の要素を作る。
 */
export const jsx = (
  type: FunctionComponent<never>,
  props: object,
  key?: Key | null,
): DisactElement => {
  return createElement(type, props, key);
};

/**
 * JSX の変換結果から呼ばれ、子を複数並べて書いた要素を作る。
 */
export const jsxs = (
  type: FunctionComponent<never>,
  props: object,
  key?: Key | null,
): DisactElement => {
  markStaticChildren(props);
  return createElement(type, props, key);
};

export declare namespace JSX {
  type Element = DisactElement;
  /** JSX のタグに使える値。async コンポーネントも許す */
  type ElementType = FunctionComponent<never>;
  interface ElementChildrenAttribute {
    children: DisactNode;
  }
  interface IntrinsicAttributes {
    key?: Key | null;
  }
}
