import type { NodePath } from "../core/host.ts";
import type { JsonValue } from "../core/json.ts";
import type { StateSnapshot } from "../core/renderer.ts";
import { MAX_CUSTOM_ID_LENGTH } from "../core/serialize.ts";
import { decodeBase64Url, encodeBase64Url, shortHash } from "./encoding.ts";

/** custom_id の形式のバージョン。形式を変えたら上げる */
const SCHEMA = "d1";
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
 * handler の位置とイベント名から、custom_id に入れる短い識別子を作る。
 * 位置の長さ（key の長さなど）によらず固定長になる。
 */
export const handlerId = (path: NodePath, event: string): string => {
  return shortHash(`${path.map((segment) => segment.id).join("/")}#${event}`);
};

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
  return encodeBase64Url(JSON.stringify([snapshot.props, snapshot.state]));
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
  const json = decodeBase64Url(encoded);
  if (json === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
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
