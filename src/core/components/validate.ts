import type { HostNode, SerializeContext } from "../host.ts";

/**
 * 文字列の長さが上限以下であることを確かめる。
 */
export const checkMaxLength = (
  context: SerializeContext,
  node: HostNode,
  field: string,
  value: string | undefined,
  max: number,
): void => {
  if (value !== undefined && value.length > max) {
    context.fail(node, `${field} は最大 ${max} 文字です（${value.length} 文字）`);
  }
};

/**
 * 数値が整数で、範囲内であることを確かめる。
 */
export const checkIntegerRange = (
  context: SerializeContext,
  node: HostNode,
  field: string,
  value: number | undefined,
  min: number,
  max: number,
): void => {
  if (value === undefined) return;
  if (!Number.isInteger(value) || value < min || value > max) {
    context.fail(node, `${field} は ${min}〜${max} の整数です（${value}）`);
  }
};
