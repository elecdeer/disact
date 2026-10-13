import type { DisactNode, FunctionComponent } from "./element.ts";

export interface SuspenseProps {
  /** 中身の描画が間に合わないときに、先に表示するもの */
  readonly fallback: DisactNode;
  /**
   * 中身を待つ最長の時間（ミリ秒）。応答の期限より早く fallback を出したいときに指定する。
   * 省略時は、応答の期限ぎりぎりまで待つ
   */
  readonly timeout?: number;
  readonly children?: DisactNode;
}

const suspenses = new WeakSet<FunctionComponent<never>>();

/**
 * 中身の描画（async コンポーネントのデータ取得など）が応答の期限に間に合わなければ、
 * 先に fallback を表示して応答し、中身ができたらメッセージを編集して差し替える。
 * 期限内に間に合えば fallback は表示しない。
 */
export const Suspense = (props: SuspenseProps): DisactNode => props.children;
suspenses.add(Suspense);

/**
 * コンポーネントが Suspense かどうかを判定する。
 */
export const isSuspense = (type: FunctionComponent<never>): boolean => suspenses.has(type);
