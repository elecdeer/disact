import {
  createElement,
  type DisactElement,
  type DisactNode,
  Fragment,
  type FunctionComponent,
  type Key,
} from "./core/element.ts";

export { Fragment };

/**
 * JSX の変換結果から呼ばれ、要素を作る。
 */
export function jsx(
  type: FunctionComponent<never>,
  props: object,
  key?: Key | null,
): DisactElement {
  return createElement(type, props, key);
}

export { jsx as jsxs };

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
