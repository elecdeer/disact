const BASE64URL_PADDING = /=+$/;

/**
 * UTF-8 の文字列を base64url（パディングなし）にする。
 */
export const encodeBase64Url = (text: string): string => {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(BASE64URL_PADDING, "");
};

/**
 * base64url（パディングなし）を UTF-8 の文字列に戻す。不正な入力なら undefined を返す。
 */
export const decodeBase64Url = (encoded: string): string | undefined => {
  try {
    const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return undefined;
  }
};

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const HASH_LENGTH = 7;

/**
 * 文字列を固定長（7 文字）の短いハッシュにする。暗号学的な強度は無い。
 */
export const shortHash = (text: string): string => {
  // FNV-1a（32bit）
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash.toString(36).padStart(HASH_LENGTH, "0");
};

const ID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ID_LENGTH = 12;

/**
 * ランダムな ID（英数字 12 文字、約 71bit）を作る。
 */
export const randomId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(ID_LENGTH));
  let id = "";
  for (const byte of bytes) {
    // 256 は 62 で割り切れないためわずかに偏るが、衝突しにくさへの影響は無視できる
    id += ID_ALPHABET[byte % ID_ALPHABET.length];
  }
  return id;
};
