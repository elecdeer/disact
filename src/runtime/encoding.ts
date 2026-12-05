const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/**
 * 文字列の 32 ビットのハッシュ（FNV-1a）を返す。暗号学的な強度は無い。
 */
export const fnv1a32 = (text: string): number => {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash;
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
