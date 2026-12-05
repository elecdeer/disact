import { describe, expect, test } from "vite-plus/test";
import { base32768Char, decodeBase32768, encodeBase32768 } from "./base32768.ts";

/**
 * 決まった種から、テスト用のバイト列を作る。
 */
const bytesOf = (length: number, seed: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (i * 131 + seed * 17 + 7) & 0xff);

describe("encodeBase32768 / decodeBase32768", () => {
  test("0〜40 バイトのどの長さでも往復でき、末尾に増えるのは 0 のバイト 1 つまで", () => {
    const results = Array.from({ length: 41 }, (_, length) => {
      const bytes = bytesOf(length, length);
      const encoded = encodeBase32768(bytes);
      const decoded = decodeBase32768(encoded) ?? new Uint8Array();
      return {
        chars: Array.from(encoded).length === Math.ceil((length * 8) / 15),
        prefix: decoded.subarray(0, length).every((byte, i) => byte === bytes[i]),
        padding: decoded.length - length <= 1 && decoded.subarray(length).every((b) => b === 0),
      };
    });

    expect(results.every((r) => r.chars && r.prefix && r.padding)).toBe(true);
  });

  test("Unicode の正規化（NFC）で変わらない文字だけを使う", () => {
    const encoded = Array.from({ length: 32768 }, (_, i) => base32768Char(i)).join("");

    expect({
      unique: new Set(Array.from(encoded)).size,
      stable: encoded.normalize("NFC") === encoded,
    }).toStrictEqual({ unique: 32768, stable: true });
  });

  test("範囲外の文字が含まれていれば undefined を返す", () => {
    expect([decodeBase32768("a"), decodeBase32768(`${base32768Char(1)}😀`)]).toStrictEqual([
      undefined,
      undefined,
    ]);
  });
});
