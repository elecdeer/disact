import {
  createElement,
  type DisactElement,
  type FunctionComponent,
  type Key,
  markStaticChildren,
} from "./core/element.ts";

export { Fragment, type JSX } from "./jsx-runtime.ts";

/**
 * 開発ビルドの JSX 変換結果から呼ばれ、要素を作る。
 * ソース位置などの追加の引数は今のところ使わない。
 */
export const jsxDEV = (
  type: FunctionComponent<never>,
  props: object,
  key?: Key | null,
  isStaticChildren?: boolean,
): DisactElement => {
  if (isStaticChildren === true) markStaticChildren(props);
  return createElement(type, props, key);
};
