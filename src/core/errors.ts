import type { NodePath } from "./host.ts";

/**
 * ツリー上の位置を表示用の文字列にする。
 *
 * @example "Container > ActionRow[1] > Button[k:ok]"
 */
export const formatPath = (path: NodePath): string => {
  return path.map((segment) => `${segment.name}[${segment.id}]`).join(" > ");
};

/**
 * 描画やシリアライズの失敗。どの要素で起きたかを path に持つ。
 */
export class DisactError extends Error {
  readonly path: NodePath;

  constructor(message: string, path: NodePath) {
    super(path.length > 0 ? `${formatPath(path)}: ${message}` : message);
    this.name = "DisactError";
    this.path = path;
  }
}
