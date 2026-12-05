// バイト列を、1 文字に 15 ビットずつ詰めた文字列にする。
// Discord の custom_id は 100 文字の上限をコードポイントで数えるので、1 文字に多くの情報を詰めるほど多く入る。
//
// 使う文字は、Unicode の正規化（NFC）で別の文字に変わらない範囲から選ぶ。
// CJK 互換漢字（U+F900〜）などは正規化で変わるので使わない。
const RANGES: readonly (readonly [start: number, end: number])[] = [
  [0x4e00, 0x9fff], // CJK 統合漢字（20992 文字）
  [0x3400, 0x4dbf], // CJK 統合漢字拡張 A（6592 文字）
  [0xac00, 0xd7a3], // ハングル音節（11172 文字）
];
const BITS = 15;
const SIZE = 1 << BITS;

const alphabet: readonly number[] = RANGES.flatMap(([start, end]) =>
  Array.from({ length: end - start + 1 }, (_, i) => start + i),
).slice(0, SIZE);
const lookup = new Map(alphabet.map((codePoint, index) => [codePoint, index]));

/**
 * 15 ビットの値（0〜32767）を 1 文字にする。
 */
export const base32768Char = (value: number): string =>
  String.fromCodePoint(alphabet[value & (SIZE - 1)] ?? 0);

/**
 * バイト列を base32768 の文字列にする。最後の文字の余ったビットは 0 で埋める。
 */
export const encodeBase32768 = (bytes: Uint8Array): string => {
  let result = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= BITS) {
      bits -= BITS;
      result += String.fromCodePoint(alphabet[(buffer >> bits) & (SIZE - 1)] ?? 0);
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) {
    result += String.fromCodePoint(alphabet[(buffer << (BITS - bits)) & (SIZE - 1)] ?? 0);
  }
  return result;
};

/**
 * base32768 の文字列をバイト列に戻す。範囲外の文字があれば undefined を返す。
 * 最後の文字の詰め物によって、末尾に 0 のバイトが 1 つ増えることがある。
 */
export const decodeBase32768 = (text: string): Uint8Array | undefined => {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = lookup.get(char.codePointAt(0) ?? -1);
    if (value === undefined) return undefined;
    buffer = (buffer << BITS) | value;
    bits += BITS;
    while (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
    buffer &= (1 << bits) - 1;
  }
  return Uint8Array.from(bytes);
};
