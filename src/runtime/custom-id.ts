import type { NodePath } from "../core/host.ts";
import type { JsonValue } from "../core/json.ts";
import type { StateSnapshot } from "../core/renderer.ts";
import { MAX_CUSTOM_ID_LENGTH } from "../core/serialize.ts";
import { decodeFirst, encode } from "cborg";
import { base32768Char, decodeBase32768, encodeBase32768 } from "./base32768.ts";
import { fnv1a32 } from "./encoding.ts";

/** custom_id の形式のバージョン。形式を変えたら上げる */
const SCHEMA = "d2";
const SEPARATOR = ":";
const VIEW_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const VERSION_PATTERN = /^[A-Za-z0-9_.-]{1,16}$/;
const INSTANCE_ID_PATTERN = /^[A-Za-z0-9]{1,32}$/;

/** view を描画し直すのに必要な情報 */
export interface ViewSnapshot {
  readonly props: JsonValue;
  readonly state: StateSnapshot;
}

/** custom_id から読み取った情報 */
export interface CustomIdData {
  readonly view: string;
  readonly version: string;
  /** handler の位置とイベントのハッシュ */
  readonly handler: string;
  readonly payload:
    | { readonly kind: "inline"; readonly snapshot: ViewSnapshot }
    | { readonly kind: "ref"; readonly instanceId: string };
}

/**
 * 文字列から、custom_id に入れる 2 文字（30 ビット）の識別子を作る。
 */
export const shortId = (text: string): string => {
  const hash = fnv1a32(text);
  return base32768Char(hash >>> 17) + base32768Char(hash >>> 2);
};

/**
 * handler の位置とイベント名から、custom_id に入れる短い識別子を作る。
 * 位置の長さ（key の長さなど）によらず 2 文字になる。
 */
export const handlerId = (path: NodePath, event: string): string =>
  shortId(`${path.map((segment) => segment.id).join("/")}#${event}`);

/**
 * view の名前とバージョンが custom_id に使える形式か確かめる。
 */
export const assertViewIdentity = (view: string, version: string): void => {
  if (!VIEW_NAME_PATTERN.test(view)) {
    throw new TypeError(`view の名前は英数字・_・- の 1〜32 文字にしてください: ${view}`);
  }
  if (!VERSION_PATTERN.test(version)) {
    throw new TypeError(
      `view のバージョンは英数字・_・.・- の 1〜16 文字にしてください: ${version}`,
    );
  }
};

/**
 * snapshot を custom_id に埋め込む文字列にする。
 */
export const encodeSnapshot = (snapshot: ViewSnapshot): string => {
  // Discord は custom_id の長さをコードポイントで数えるので、CBOR を 1 文字 15 ビットの文字列に詰める
  return encodeBase32768(encode([snapshot.props, snapshot.state]));
};

/**
 * custom_id を組み立てる。100 文字を超える場合は undefined を返す。
 */
export const encodeCustomId = (data: CustomIdData): string | undefined => {
  const payload =
    data.payload.kind === "inline"
      ? `i${SEPARATOR}${encodeSnapshot(data.payload.snapshot)}`
      : `r${SEPARATOR}${data.payload.instanceId}`;
  const id = [SCHEMA, data.view, data.version, data.handler, payload].join(SEPARATOR);
  return id.length <= MAX_CUSTOM_ID_LENGTH ? id : undefined;
};

/** disact が作った custom_id の形（形式のバージョンは問わない） */
const DISACT_CUSTOM_ID_PATTERN = /^d\d+:[A-Za-z0-9_-]{1,32}:/;

/**
 * disact が作った custom_id かどうかを判定する。古い形式や壊れたものも含む。
 * decodeCustomId で読めないが disact のものである場合に、期限切れとして扱うために使う。
 */
export const isDisactCustomId = (customId: string): boolean =>
  DISACT_CUSTOM_ID_PATTERN.test(customId);

/**
 * custom_id を読み取る。disact が作ったものでなければ undefined を返す。
 */
export const decodeCustomId = (customId: string): CustomIdData | undefined => {
  const parts = customId.split(SEPARATOR);
  if (parts.length !== 6) return undefined;
  const [schema, view, version, handler, kind, data] = parts;
  if (
    schema !== SCHEMA ||
    view === undefined ||
    version === undefined ||
    handler === undefined ||
    data === undefined ||
    !VIEW_NAME_PATTERN.test(view) ||
    !VERSION_PATTERN.test(version)
  ) {
    return undefined;
  }

  if (kind === "r") {
    if (!INSTANCE_ID_PATTERN.test(data)) return undefined;
    return { view, version, handler, payload: { kind: "ref", instanceId: data } };
  }
  if (kind === "i") {
    const snapshot = decodeSnapshot(data);
    if (snapshot === undefined) return undefined;
    return { view, version, handler, payload: { kind: "inline", snapshot } };
  }
  return undefined;
};

/**
 * custom_id に埋め込んだ snapshot を読み取る。形式が不正なら undefined を返す。
 */
const decodeSnapshot = (encoded: string): ViewSnapshot | undefined => {
  const bytes = decodeBase32768(encoded);
  if (bytes === undefined) return undefined;
  let parsed: unknown;
  try {
    const [value, remainder] = decodeFirst(bytes, { strict: true, allowUndefined: false });
    // base32768 の最後の文字の詰め物で、末尾に 0 のバイトが 1 つ増えることがある
    if (remainder.some((byte) => byte !== 0)) return undefined;
    parsed = value;
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return undefined;
  const [props, state]: readonly unknown[] = parsed;
  return toSnapshot({ props, state });
};

/**
 * JSON 文字列にした snapshot（{ props, state }）を読み取る。形式が不正なら undefined を返す。
 */
export const parseSnapshot = (json: string): ViewSnapshot | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("props" in parsed) ||
    !("state" in parsed)
  ) {
    return undefined;
  }
  return toSnapshot({ props: parsed.props, state: parsed.state });
};

/**
 * JSON から読んだ値を ViewSnapshot として検証する。
 */
const toSnapshot = (value: { props: unknown; state: unknown }): ViewSnapshot | undefined => {
  if (!isStateSnapshot(value.state)) return undefined;
  // JSON.parse の結果なので、props は JSON の値
  return { props: value.props as JsonValue, state: value.state };
};

/**
 * 値が StateSnapshot の形をしているか確かめる。
 */
const isStateSnapshot = (value: unknown): value is StateSnapshot => {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (states) => typeof states === "object" && states !== null && !Array.isArray(states),
    )
  );
};
