import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vite-plus/test";

// ガイドと README の TypeScript のコードブロックは、型チェックとテストを通した例のファイルからの抜粋にする。
// コードブロックを例のファイルと別に書くと、API を変えたときにガイドだけが古いまま残るため。
// 抜粋かどうかは、空白を除いたコードブロックの内容が、空白を除いた例のファイルに含まれるかで判定する。
// 行の並びで比べないのは、フォーマッタが Markdown のコードブロックを行頭からの字下げで整形し直し、
// 元のファイルと違う位置で折り返す（折り返しに合わせて末尾のカンマも増減する）ため。
// 途中を省略するときは `// ...` だけの行で区切り、区切った各部分がそれぞれ同じファイルに含まれればよい。
// 抜粋でないコードブロック（discord.js との接続など）は、直前の行に `<!-- unchecked -->` を書く。

const ROOT = join(import.meta.dirname, "../../..");
const DOCS = [
  join(ROOT, "README.md"),
  ...readdirSync(join(ROOT, "docs/guide"))
    .filter((name) => name.endsWith(".md"))
    .map((name) => join(ROOT, "docs/guide", name)),
];
const SOURCE_DIRS = [join(ROOT, "docs/guide/examples"), join(ROOT, "examples/bot/src")];
const UNCHECKED = "<!-- unchecked -->";
const OMISSION = "// ...";

interface CodeBlock {
  readonly file: string;
  readonly line: number;
  readonly lines: readonly string[];
}

/**
 * ディレクトリの下の TypeScript のファイルを再帰的に集める。
 */
const listSources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listSources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });

/**
 * 比べるために、空白と、閉じ括弧の直前のカンマ（折り返したときだけ付く末尾のカンマ）を除く。
 */
const compact = (code: string): string =>
  code
    .replace(/\s+/g, "")
    .replace(/,(?=[)\]}])/g, "")
    .replace(/,$/, "");

/**
 * Markdown から、検査する TypeScript のコードブロックを取り出す。
 */
const extractBlocks = (file: string): CodeBlock[] => {
  const lines = readFileSync(file, "utf8").split("\n");
  const blocks: CodeBlock[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^```(ts|tsx)\s*$/.test(lines[i] ?? "")) continue;
    const start = i;
    const body: string[] = [];
    for (i += 1; i < lines.length && lines[i] !== "```"; i += 1) body.push(lines[i] ?? "");
    const previous = lines.slice(0, start).findLast((line) => line.trim() !== "");
    if (previous?.trim() !== UNCHECKED) {
      blocks.push({ file: relative(ROOT, file), line: start + 1, lines: body });
    }
  }
  return blocks;
};

/**
 * コードブロックを `// ...` の行で区切り、それぞれを比べる形にする。
 */
const splitChunks = (lines: readonly string[]): string[] => {
  const chunks: string[][] = [[]];
  for (const line of lines) {
    if (line.trim() === OMISSION) chunks.push([]);
    else chunks.at(-1)?.push(line);
  }
  return chunks.map((chunk) => compact(chunk.join("\n"))).filter((chunk) => chunk !== "");
};

const sources = SOURCE_DIRS.flatMap(listSources).map((path) => ({
  path: relative(ROOT, path),
  code: compact(readFileSync(path, "utf8")),
}));
const blocks = DOCS.flatMap(extractBlocks);

describe("ガイドのコード例", () => {
  test("検査するコードブロックがある", () => {
    expect(blocks.length).toBeGreaterThan(0);
  });

  test.each(blocks.map((block) => [`${block.file}:${block.line}`, block] as const))(
    "%s は例のファイルからの抜粋になっている",
    (_, block) => {
      const chunks = splitChunks(block.lines);
      const found = sources.find((source) => chunks.every((chunk) => source.code.includes(chunk)));
      // 見つからなかったときに、どの部分が含まれていないかを分かりやすくする
      const missing =
        found === undefined
          ? chunks.find((chunk) => !sources.some((source) => source.code.includes(chunk)))
          : undefined;
      expect({ found: found !== undefined, missing }).toStrictEqual({
        found: true,
        missing: undefined,
      });
    },
  );
});
