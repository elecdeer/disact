import { describe, expect, test } from "vite-plus/test";
import {
  assertViewIdentity,
  type CustomIdData,
  decodeCustomId,
  encodeCustomId,
  handlerId,
} from "./custom-id.ts";
import { decodeBase64Url, encodeBase64Url, randomId, shortHash } from "./encoding.ts";

describe("encodeBase64Url / decodeBase64Url", () => {
  test.each(["", "a", "ab", "abc", "日本語と絵文字🎉", '{"a":[1,2]}'])(
    "UTF-8 の文字列を往復できる: %s",
    (text) => {
      const encoded = encodeBase64Url(text);

      expect({
        decoded: decodeBase64Url(encoded),
        urlSafe: /^[A-Za-z0-9_-]*$/.test(encoded),
      }).toStrictEqual({ decoded: text, urlSafe: true });
    },
  );

  test("不正な入力なら undefined を返す", () => {
    expect([decodeBase64Url("!!!"), decodeBase64Url("_w")]).toStrictEqual([undefined, undefined]);
  });
});

describe("shortHash", () => {
  test("同じ入力には同じ 7 文字を返し、違う入力には違う値を返す", () => {
    const hashes = ["0/1#click", "0/1#click", "0/2#click", ""].map(shortHash);

    expect({
      lengths: hashes.map((hash) => hash.length),
      stable: hashes[0] === hashes[1],
      distinct: hashes[0] !== hashes[2],
    }).toStrictEqual({ lengths: [7, 7, 7, 7], stable: true, distinct: true });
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

    expect({ lengths: ids.map((id) => id.length), unique: new Set(ids).size }).toStrictEqual({
      lengths: [7, 7, 7],
      unique: 3,
    });
  });
});

describe("encodeCustomId / decodeCustomId", () => {
  test("snapshot を埋め込んだ custom_id を往復できる", () => {
    const data: CustomIdData = {
      view: "counter",
      version: "1",
      handler: "abc1234",
      payload: {
        kind: "inline",
        snapshot: { props: { label: "回数" }, state: { "0": { "0": 3 } } },
      },
    };

    const encoded = encodeCustomId(data);

    expect({ encoded, decoded: encoded === undefined ? undefined : decodeCustomId(encoded) })
      .toMatchInlineSnapshot(`
        {
          "decoded": {
            "handler": "abc1234",
            "payload": {
              "kind": "inline",
              "snapshot": {
                "props": {
                  "label": "回数",
                },
                "state": {
                  "0": {
                    "0": 3,
                  },
                },
              },
            },
            "version": "1",
            "view": "counter",
          },
          "encoded": "d1:counter:1:abc1234:i:W3sibGFiZWwiOiLlm57mlbAifSx7IjAiOnsiMCI6M319XQ",
        }
      `);
  });

  test("instance ID を入れた custom_id を往復できる", () => {
    const data: CustomIdData = {
      view: "counter",
      version: "1",
      handler: "abc1234",
      payload: { kind: "ref", instanceId: "AbCdEf123456" },
    };

    const encoded = encodeCustomId(data);

    expect({
      encoded,
      decoded: encoded === undefined ? undefined : decodeCustomId(encoded),
    }).toStrictEqual({
      encoded: "d1:counter:1:abc1234:r:AbCdEf123456",
      decoded: data,
    });
  });

  test("100 文字を超えるなら undefined を返す", () => {
    const encoded = encodeCustomId({
      view: "counter",
      version: "1",
      handler: "abc1234",
      payload: { kind: "inline", snapshot: { props: "x".repeat(100), state: {} } },
    });

    expect(encoded).toBeUndefined();
  });

  test.each([
    "other-bot:button",
    "d0:counter:1:abc1234:r:AbCdEf123456",
    "d1:counter:1:abc1234:x:AbCdEf123456",
    "d1:counter:1:abc1234:r:has-dash",
    "d1:counter:1:abc1234:i:!!!",
    `d1:counter:1:abc1234:i:${encodeBase64Url("not json")}`,
    `d1:counter:1:abc1234:i:${encodeBase64Url("[1,[]]")}`,
  ])("disact の形式でなければ undefined を返す: %s", (customId) => {
    expect(decodeCustomId(customId)).toBeUndefined();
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
