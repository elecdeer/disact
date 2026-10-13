import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { SimCommand } from "../shared/types.ts";

/**
 * 値が SimCommand の形をしているか確かめる。
 */
const isCommand = (value: unknown): value is SimCommand =>
  typeof value === "object" &&
  value !== null &&
  "id" in value &&
  typeof value.id === "string" &&
  "name" in value &&
  typeof value.name === "string" &&
  "description" in value &&
  typeof value.description === "string";

/**
 * 保存してあるコマンドを読む。ファイルが無いか読めなければ空にする。
 */
export const loadCommands = async (path: string): Promise<readonly SimCommand[]> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    return Array.isArray(parsed) ? parsed.filter(isCommand) : [];
  } catch {
    return [];
  }
};

/**
 * コマンドを保存する。シミュレータを再起動しても登録し直さずに済むようにするため。
 */
export const saveCommands = async (
  path: string,
  commands: readonly SimCommand[],
): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(commands, null, 2)}\n`);
};
