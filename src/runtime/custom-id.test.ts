import { encode } from "cborg";
import { describe, expect, test } from "vite-plus/test";
import { encodeBase32768 } from "./base32768.ts";
import {
  assertViewIdentity,
  type CustomIdData,
  decodeCustomId,
  encodeCustomId,
  handlerId,
  isDisactCustomId,
  packSnapshot,
  shortId,
  unpackSnapshot,
} from "./custom-id.ts";
import { randomId } from "./encoding.ts";

describe("shortId", () => {
  test("同じ入力には同じ 2 文字を返し、違う入力には違う値を返す", () => {
    const ids = ["0/1#click", "0/1#click", "0/2#click", ""].map(shortId);

    expect({
      lengths: ids.map((id) => Array.from(id).length),
      stable: ids[0] === ids[1],
      distinct: ids[0] !== ids[2],
    }).toStrictEqual({ lengths: [2, 2, 2, 2], stable: true, distinct: true });
  });
});

describe("randomId", () => {
  test("英数字 12 文字の ID を作る", () => {
    const ids = Array.from({ length: 100 }, randomId);

    expect({
      format: ids.every((id) => /^[A-Za-z0-9]{12}$/.test(id)),
      unique: new Set(ids).size,
    }).toStrictEqual({ format: true, unique: 100 });
  });
});

describe("handlerId", () => {
  test("key が長くても固定長で、位置かイベントが違えば別の値になる", () => {
    const long = [{ name: "Button", id: `k:${"x".repeat(200)}` }];

    const ids = [
      handlerId(long, "click"),
      handlerId(long, "select"),
      handlerId([{ name: "Button", id: "0" }], "click"),
    ];

    expect({
      lengths: ids.map((id) => Array.from(id).length),
      unique: new Set(ids).size,
    }).toStrictEqual({ lengths: [2, 2, 2], unique: 3 });
  });
});

describe("encodeCustomId / decodeCustomId", () => {
  const handler = shortId("handler");

  test("snapshot を埋め込んだ custom_id を往復できる", () => {
    const data: CustomIdData = {
      view: "counter",
      version: "1",
      handler,
      payload: {
        kind: "inline",
        snapshot: { props: { label: "回数" }, state: { "0": { "0": 3 } } },
      },
    };

    const encoded = encodeCustomId(data);

    expect({
      prefix: encoded?.startsWith(`d3i:counter:1${handler}`),
      length: Array.from(encoded ?? "").length,
      decoded: encoded === undefined ? undefined : decodeCustomId(encoded),
    }).toStrictEqual({ prefix: true, length: 26, decoded: data });
  });

  test("instance ID を入れた custom_id を往復できる", () => {
    const data: CustomIdData = {
      view: "counter",
      version: "1",
      handler,
      payload: { kind: "ref", instanceId: "AbCdEf123456" },
    };

    const encoded = encodeCustomId(data);

    expect({
      encoded,
      decoded: encoded === undefined ? undefined : decodeCustomId(encoded),
    }).toStrictEqual({
      encoded: `d3r:counter:1${handler}AbCdEf123456`,
      decoded: data,
    });
  });

  test("日本語を含む snapshot も 1 文字を 1 文字として数え、100 文字までなら埋め込む", () => {
    const fits = (label: string) =>
      encodeCustomId({
        view: "counter",
        version: "1",
        handler,
        payload: { kind: "inline", snapshot: { props: { label }, state: {} } },
      });

    // 固定部分の 14 文字を除いた 86 文字に 15 ビットずつ、約 161 バイト入る
    expect([fits("あ".repeat(40)) !== undefined, fits("あ".repeat(60))]).toStrictEqual([
      true,
      undefined,
    ]);
  });

  test("100 文字を超えるなら undefined を返す", () => {
    const encoded = encodeCustomId({
      view: "counter",
      version: "1",
      handler,
      payload: { kind: "inline", snapshot: { props: "x".repeat(300), state: {} } },
    });

    expect(encoded).toBeUndefined();
  });

  test.each([
    ["他の Bot の custom_id", "other-bot:button"],
    ["古い形式", `d2:counter:1:${shortId("x")}:r:AbCdEf123456`],
    ["未知の種類", `d3x:counter:1${shortId("x")}AbCdEf123456`],
    ["handler が無い", "d3r:counter:1AbCdEf123456"],
    ["instance ID に記号", `d3r:counter:1${shortId("x")}has-dash`],
    ["base32768 の範囲外の文字", `d3i:counter:1${shortId("x")}abc`],
    [
      "CBOR として不正",
      `d3i:counter:1${shortId("x")}${encodeBase32768(Uint8Array.of(0xff, 0xff))}`,
    ],
    ["配列でない", `d3i:counter:1${shortId("x")}${encodeBase32768(encode({ a: 1 }))}`],
    ["state の位置が無い", `d3i:counter:1${shortId("x")}${encodeBase32768(encode([{}, 0, 1]))}`],
    ["番号に値が無い", `d3i:counter:1${shortId("x")}${encodeBase32768(encode([{}, [0], 0]))}`],
  ])("disact の形式でなければ undefined を返す: %s", (_, customId) => {
    expect(decodeCustomId(customId)).toBeUndefined();
  });
});

describe("packSnapshot / unpackSnapshot", () => {
  test("位置と番号の整数の形の段は整数にし、key などの文字列はそのまま残して往復できる", () => {
    const snapshot = {
      props: { label: "回数" },
      state: {
        "0/0": { "0": 1, "2": "dark" },
        "0/k:a/b/@slot": { "0": [1, 2] },
        "01": { x: null },
        "": {},
      },
    };

    const packed = packSnapshot(snapshot);

    expect({ packed, unpacked: unpackSnapshot(packed) }).toStrictEqual({
      packed: [
        { label: "回数" },
        [0, 0],
        0,
        1,
        2,
        "dark",
        [0, "k:a", "b", "@slot"],
        0,
        [1, 2],
        ["01"],
        "x",
        null,
        [""],
      ],
      unpacked: snapshot,
    });
  });

  test("state のキーを文字列で入れるより短くなる", () => {
    const snapshot = { props: {}, state: { "0/0": { "0": 1 } } };

    expect({
      packed: encode(packSnapshot(snapshot)).length,
      plain: encode([snapshot.props, snapshot.state]).length,
    }).toStrictEqual({ packed: 7, plain: 11 });
  });
});

describe("isDisactCustomId", () => {
  test("古い形式も含めて disact の custom_id を見分ける", () => {
    expect([
      isDisactCustomId(`d3i:counter:1${shortId("x")}壊れた`),
      isDisactCustomId(`d2:counter:1:${shortId("x")}:r:AbCdEf123456`),
      isDisactCustomId("other-bot:button"),
      isDisactCustomId("nickname"),
    ]).toStrictEqual([true, true, false, false]);
  });
});

describe("assertViewIdentity", () => {
  test.each([
    ["has:colon", "1", "view の名前は英数字・_・- の 1〜32 文字にしてください: has:colon"],
    ["counter", "", "view のバージョンは英数字・_・.・- の 1〜16 文字にしてください: "],
  ])("custom_id に使えない名前やバージョンはエラーにする: %s", (view, version, message) => {
    expect(() => assertViewIdentity(view, version)).toThrowError(message);
  });
});
