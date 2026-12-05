import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { loadCommands, loadLatency, saveJson } from "./settings-file.ts";

/**
 * テスト用の空のディレクトリを作る。
 */
const tempDir = () => mkdtemp(join(tmpdir(), "disact-simulator-"));

describe("settings-file", () => {
  test("保存したコマンドを読み戻せる（ディレクトリが無ければ作る）", async () => {
    const path = join(await tempDir(), "nested", "commands.json");
    const commands = [{ id: "1000000000000000001", name: "ping", description: "疎通確認" }];

    await saveJson(path, commands);

    expect(await loadCommands(path)).toStrictEqual(commands);
  });

  test("ファイルが無いか壊れていれば空にし、形の違う項目は読み飛ばす", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "broken.json"), "{");
    await writeFile(
      join(dir, "mixed.json"),
      JSON.stringify([{ id: 1 }, { id: "2", name: "a", description: "" }]),
    );

    expect([
      await loadCommands(join(dir, "missing.json")),
      await loadCommands(join(dir, "broken.json")),
      await loadCommands(join(dir, "mixed.json")),
    ]).toStrictEqual([[], [], [{ id: "2", name: "a", description: "" }]]);
  });

  test("遅延の設定は、形が正しいときだけ読む", async () => {
    const dir = await tempDir();
    const latency = { interaction: { min: 50, max: 150 }, api: { min: 100, max: 300 } };
    await saveJson(join(dir, "ok.json"), latency);
    await saveJson(join(dir, "inverted.json"), { ...latency, api: { min: 300, max: 100 } });

    expect([
      await loadLatency(join(dir, "ok.json")),
      await loadLatency(join(dir, "inverted.json")),
      await loadLatency(join(dir, "missing.json")),
    ]).toStrictEqual([latency, undefined, undefined]);
  });
});
