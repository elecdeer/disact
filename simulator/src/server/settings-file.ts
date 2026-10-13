import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { simLatencySchema } from "../shared/action.ts";
import type { SimCommand, SimLatency } from "../shared/types.ts";

// シミュレータを再起動しても残したい設定（登録されたコマンド・遅延）を、JSON のファイルに保存する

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
 * JSON のファイルを読む。ファイルが無いか読めなければ undefined。
 */
const readJsonFile = async (path: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
};

/**
 * 保存してあるコマンドを読む。ファイルが無いか読めなければ空にする。
 */
export const loadCommands = async (path: string): Promise<readonly SimCommand[]> => {
  const parsed = await readJsonFile(path);
  return Array.isArray(parsed) ? parsed.filter(isCommand) : [];
};

/**
 * 保存してある遅延の設定を読む。無いか形が違えば undefined（遅延なしで始める）。
 */
export const loadLatency = async (path: string): Promise<SimLatency | undefined> => {
  const result = simLatencySchema.safeParse(await readJsonFile(path));
  return result.success ? result.data : undefined;
};

/**
 * 値を JSON にして保存する。ディレクトリが無ければ作る。
 */
export const saveJson = async (path: string, value: unknown): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
};
