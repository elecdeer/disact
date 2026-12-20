import type { NodePath } from "../core/host.ts";
import type { JsonValue } from "../core/json.ts";
import type { StateSnapshot } from "../core/renderer.ts";
import { MAX_CUSTOM_ID_LENGTH } from "../core/serialize.ts";
import { decodeFirst, encode } from "cborg";
import { base32768Char, decodeBase32768, encodeBase32768 } from "./base32768.ts";
import { fnv1a32 } from "./encoding.ts";

/** custom_id の形式のバージョン。形式を変えたら上げる */
const SCHEMA = "d3";
const SEPARATOR = ":";
const VIEW_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const VERSION_PATTERN = /^[A-Za-z0-9_.-]{1,16}$/;
const INSTANCE_ID_PATTERN = /^[A-Za-z0-9]{1,32}$/;

/**
 * CBOR に書き出すときの設定。
 * 値が undefined のプロパティは、JSON にしたときと同じく書かない（JsonCompatible が許す形）。
 * 書くと、読み戻しの allowUndefined: false で拒まれる
 */
const ENCODE_OPTIONS = { ignoreUndefinedProperties: true } as const;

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

/** 整数として書いても元の文字列に戻せる、位置やフックの番号の形 */
const INDEX_PATTERN = /^(0|[1-9]\d{0,8})$/;

/**
 * 位置やフックの番号の文字列を、CBOR で短くなる整数にする。整数の形でなければ（key など）文字列のまま。
 */
const packKey = (key: string): number | string => (INDEX_PATTERN.test(key) ? Number(key) : key);

/**
 * snapshot を、custom_id に詰める CBOR の値にする。
 *
 * state のキー（"0/1" のような位置と、"0" のようなフックの番号）を文字列のまま入れると長いので、
 * `[props, 位置, 番号, 値, 番号, 値, 位置, 番号, 値, …]` の平らな配列にする。
 * 位置は "/" で区切った配列で、整数の形の段は整数にする（key を含む段は文字列のまま）。
 * 番号の場所に配列があれば、次の位置の始まりとして読む。
 */
export const packSnapshot = (snapshot: ViewSnapshot): unknown[] => [
  snapshot.props,
  ...Object.entries(snapshot.state).flatMap(([path, states]) => [
    path.split("/").map(packKey),
    ...Object.entries(states).flatMap(([index, value]) => [packKey(index), value]),
  ]),
];

/**
 * packSnapshot で詰めた値を snapshot に戻す。形が不正なら undefined を返す。
 */
export const unpackSnapshot = (packed: unknown): ViewSnapshot | undefined => {
  if (!Array.isArray(packed) || packed.length === 0) return undefined;
  const [props, ...rest]: readonly unknown[] = packed;
  const state: Record<string, Record<string, JsonValue>> = {};
  let current: Record<string, JsonValue> | undefined;
  for (let i = 0; i < rest.length; i += 1) {
    const item = rest[i];
    if (Array.isArray(item)) {
      if (!item.every((segment) => typeof segment === "number" || typeof segment === "string")) {
        return undefined;
      }
      current = {};
      state[item.join("/")] = current;
    } else if (
      (typeof item === "number" || typeof item === "string") &&
      current !== undefined &&
      i + 1 < rest.length
    ) {
      i += 1;
      // CBOR から読んだ値で、undefined は decodeFirst の allowUndefined: false で弾いている
      current[String(item)] = rest[i] as JsonValue;
    } else {
      return undefined;
    }
  }
  // CBOR から読んだ値なので、props は JSON の値
  return { props: props as JsonValue, state };
};

/**
 * snapshot を custom_id に埋め込む文字列にする。
 */
export const encodeSnapshot = (snapshot: ViewSnapshot): string => {
  // Discord は custom_id の長さをコードポイントで数えるので、CBOR を 1 文字 15 ビットの文字列に詰める
  return encodeBase32768(encode(packSnapshot(snapshot), ENCODE_OPTIONS));
};

/**
 * custom_id を組み立てる。100 文字を超える場合は undefined を返す。
 *
 * 形式は `d3<i|r>:<view>:<version><handler><data>`。
 * handler は base32768 の 2 文字（漢字かハングル）で、version に使える英数字と区別できるので、前後に区切りを入れない。
 */
export const encodeCustomId = (data: CustomIdData): string | undefined => {
  const [kind, body] =
    data.payload.kind === "inline"
      ? ["i", encodeSnapshot(data.payload.snapshot)]
      : ["r", data.payload.instanceId];
  const id = `${SCHEMA}${kind}${SEPARATOR}${data.view}${SEPARATOR}${data.version}${data.handler}${body}`;
  return Array.from(id).length <= MAX_CUSTOM_ID_LENGTH ? id : undefined;
};

/** コマンドから開いた modal の custom_id の形 */
const COMMAND_MODAL_PATTERN = new RegExp(`^${SCHEMA}c:([^:]{1,32}):(.*)$`, "su");

/**
 * コマンドから開いた modal の custom_id を組み立てる。100 文字を超える場合は undefined を返す。
 *
 * 形式は `d3c:<command>:<props>`。コマンド名には Discord の規則で ":" を使えないので区切りにできる。
 * コマンド名に漢字などが入りうるため、base32768 の props とは ":" で区切る。
 */
export const encodeCommandModalCustomId = (
  command: string,
  props: JsonValue,
): string | undefined => {
  const id = `${SCHEMA}c${SEPARATOR}${command}${SEPARATOR}${encodeBase32768(encode(props, ENCODE_OPTIONS))}`;
  return Array.from(id).length <= MAX_CUSTOM_ID_LENGTH ? id : undefined;
};

/**
 * コマンドから開いた modal の custom_id を読み取る。その形でなければ undefined を返す。
 */
export const decodeCommandModalCustomId = (
  customId: string,
): { readonly command: string; readonly props: JsonValue } | undefined => {
  const match = COMMAND_MODAL_PATTERN.exec(customId);
  const [, command, data] = match ?? [];
  if (command === undefined || data === undefined) return undefined;
  const bytes = decodeBase32768(data);
  if (bytes === undefined) return undefined;
  try {
    const [value, remainder] = decodeFirst(bytes, { strict: true, allowUndefined: false });
    // base32768 の最後の文字の詰め物で、末尾に 0 のバイトが 1 つ増えることがある
    if (remainder.some((byte) => byte !== 0)) return undefined;
    // CBOR に詰めたのは JSON の値（open に渡した props）
    return { command, props: value as JsonValue };
  } catch {
    return undefined;
  }
};

/** disact が作った custom_id の形（形式のバージョンは問わない。d2 までは `d2:<view>:` の形） */
const DISACT_CUSTOM_ID_PATTERN = /^d\d+[a-z]?:[A-Za-z0-9_-]{1,32}:/;

/** d3 の形式 */
const CUSTOM_ID_PATTERN = new RegExp(
  `^${SCHEMA}([ir]):([A-Za-z0-9_-]{1,32}):([A-Za-z0-9_.-]{1,16})(.{2})(.*)$`,
  "su",
);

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
  const match = CUSTOM_ID_PATTERN.exec(customId);
  if (match === null) return undefined;
  const [, kind, view, version, handler, data] = match;
  if (view === undefined || version === undefined || handler === undefined || data === undefined) {
    return undefined;
  }
  // handler は base32768 の文字。英数字なら version の続きを読み違えている
  if (decodeBase32768(handler) === undefined) return undefined;

  if (kind === "r") {
    if (!INSTANCE_ID_PATTERN.test(data)) return undefined;
    return { view, version, handler, payload: { kind: "ref", instanceId: data } };
  }
  const snapshot = decodeSnapshot(data);
  if (snapshot === undefined) return undefined;
  return { view, version, handler, payload: { kind: "inline", snapshot } };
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
  const snapshot = unpackSnapshot(parsed);
  return snapshot === undefined ? undefined : toSnapshot(snapshot);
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
