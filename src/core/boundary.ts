import type { DisactNode, FunctionComponent } from "./element.ts";

export interface ErrorBoundaryProps {
  /** 子の描画で例外が起きたときに代わりに描画するもの。関数なら例外を受け取って描画する */
  readonly fallback: DisactNode | ((error: unknown) => DisactNode);
  /** 子の描画で起きた例外を受け取る（ログの記録など） */
  readonly onError?: (error: unknown) => void;
  readonly children?: DisactNode;
}

// disact が 2 重に読み込まれても ErrorBoundary を見分けられるよう、WeakSet ではなく Symbol.for のキーで印を付ける
const ERROR_BOUNDARY: unique symbol = Symbol.for("disact.error-boundary");

/**
 * 子の描画で例外が起きたら、代わりに fallback を描画する。
 * async コンポーネントの失敗も含め、描画中の例外だけを扱う。handler の中の例外や、
 * 描画結果の検証（コンポーネント数の上限など）のエラーは対象外。
 */
export const ErrorBoundary = (props: ErrorBoundaryProps): DisactNode => props.children;
Object.defineProperty(ErrorBoundary, ERROR_BOUNDARY, { value: true });

/**
 * コンポーネントが ErrorBoundary かどうかを判定する。
 */
export const isErrorBoundary = (type: FunctionComponent<never>): boolean => ERROR_BOUNDARY in type;
