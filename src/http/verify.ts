const HEX_PATTERN = /^(?:[0-9a-fA-F]{2})+$/;

/**
 * 16 進数の文字列をバイト列にする。不正な形式なら undefined を返す。
 */
const hexToBytes = (hex: string): Uint8Array<ArrayBuffer> | undefined => {
  if (!HEX_PATTERN.test(hex)) return undefined;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
};

/**
 * Discord の Developer Portal に表示されるアプリケーションの公開鍵（16 進数）を読み込む。
 */
export const importPublicKey = async (publicKeyHex: string): Promise<CryptoKey> => {
  const bytes = hexToBytes(publicKeyHex);
  if (bytes === undefined) {
    throw new TypeError("公開鍵は 16 進数の文字列で指定してください");
  }
  return crypto.subtle.importKey("raw", bytes, { name: "Ed25519" }, false, ["verify"]);
};

/**
 * Discord から送られたリクエストの署名を検証する。
 *
 * @param signature X-Signature-Ed25519 ヘッダーの値
 * @param timestamp X-Signature-Timestamp ヘッダーの値
 * @param body リクエストボディの文字列
 */
export const verifySignature = async (
  publicKey: CryptoKey,
  signature: string,
  timestamp: string,
  body: string,
): Promise<boolean> => {
  const signatureBytes = hexToBytes(signature);
  if (signatureBytes === undefined) return false;
  try {
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      publicKey,
      signatureBytes,
      new TextEncoder().encode(timestamp + body),
    );
  } catch {
    return false;
  }
};
