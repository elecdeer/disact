import { describe, expect, test } from "vite-plus/test";
import { splitCustomIdLine } from "./custom-id-line.ts";

/**
 * 文字列をトークンの並びにする（shiki のトークンの代わり）。
 */
const tokens = (...contents: string[]) => contents.map((content) => ({ content }));

describe("splitCustomIdLine", () => {
  test("custom_id の行から、値の文字列リテラルのトークンを分けて取り出す", () => {
    const line = splitCustomIdLine(
      tokens('    "', "custom_id", '"', ": ", '"', 'd2:a:0:\\"x', '"', ","),
    );

    expect(line).toStrictEqual({
      before: tokens('    "', "custom_id", '"', ": "),
      value: tokens('"', 'd2:a:0:\\"x', '"'),
      after: tokens(","),
      customId: 'd2:a:0:"x',
    });
  });

  test("custom_id 以外の行は対象にしない", () => {
    expect([
      splitCustomIdLine(tokens('  "label": "+1",')),
      splitCustomIdLine(tokens('  "content": "\\"custom_id\\": \\"x\\""')),
    ]).toStrictEqual([undefined, undefined]);
  });
});
