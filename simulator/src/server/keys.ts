import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface SimulatorKeys {
  readonly privateKey: KeyObject;
  /** Bot の DISCORD_PUBLIC_KEY に設定する、16 進数の公開鍵 */
  readonly publicKeyHex: string;
}

/**
 * 公開鍵を、Discord の Developer Portal と同じ 16 進数の形式にする。
 */
const toHex = (publicKey: KeyObject): string => {
  const jwk = publicKey.export({ format: "jwk" });
  return Buffer.from(jwk.x ?? "", "base64url").toString("hex");
};

/**
 * interaction の署名に使う鍵を読み込む。無ければ作って保存する。
 * 再起動しても Bot に設定した公開鍵を変えずに済むよう、ファイルに保存して使い回す。
 */
export const loadKeys = async (path: string): Promise<SimulatorKeys> => {
  try {
    const privateKey = createPrivateKey(await readFile(path, "utf8"));
    return { privateKey, publicKeyHex: toHex(createPublicKey(privateKey)) };
  } catch {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 });
    return { privateKey, publicKeyHex: toHex(publicKey) };
  }
};
