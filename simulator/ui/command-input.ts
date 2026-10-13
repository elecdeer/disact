import type { SimCommand } from "../src/shared/types.ts";

/**
 * 入力から、コマンド名として探す文字列を取り出す。`/` で始まらなければ undefined。
 */
export const commandQuery = (input: string): string | undefined =>
  input.startsWith("/")
    ? (input.slice(1).trimStart().split(/\s/)[0] ?? "").toLowerCase()
    : undefined;

/**
 * 入力に前方一致するコマンドを返す（大文字と小文字は区別しない）。
 */
export const matchCommands = (
  commands: readonly SimCommand[],
  input: string,
): readonly SimCommand[] => {
  const query = commandQuery(input);
  if (query === undefined) return [];
  return commands.filter((command) => command.name.toLowerCase().startsWith(query));
};

/**
 * 候補の選択を移動する。端まで行ったら反対の端に戻る。
 */
export const moveIndex = (index: number, delta: number, length: number): number =>
  length === 0 ? 0 : (((index + delta) % length) + length) % length;
