import { assert, describe, expect, test } from "vite-plus/test";
import type { MessageFileData } from "../core/components/message.ts";
import {
  encodeBody,
  responseFiles,
  splitFiles,
  splitResponseFiles,
  toBlob,
} from "./message-body.ts";

describe("splitFiles", () => {
  test("files を取り除き、files[n] の n を id にした attachments を入れる", () => {
    const result = splitFiles({
      components: [],
      files: [
        { name: "a.png", data: "a", description: "画像" },
        { name: "b.txt", data: "b" },
      ],
    });

    expect(result.data).toStrictEqual({
      components: [],
      attachments: [
        { id: 0, filename: "a.png", description: "画像" },
        { id: 1, filename: "b.txt", description: undefined },
      ],
    });
  });

  test("添付ファイルが無ければ attachments を入れない", () => {
    expect(splitFiles({ components: [], files: [] })).toStrictEqual({
      data: { components: [] },
      files: [],
    });
  });
});

describe("splitResponseFiles / responseFiles", () => {
  test("メッセージの応答だけ添付ファイルを取り出す", () => {
    const files = [{ name: "a.txt", data: "a" }];

    expect({
      message: responseFiles({ type: 4, data: { files } }),
      update: splitResponseFiles({ type: 7, data: { files } }).response,
      deferred: responseFiles({ type: 6 }),
    }).toStrictEqual({
      message: files,
      update: {
        type: 7,
        data: { attachments: [{ id: 0, filename: "a.txt", description: undefined }] },
      },
      deferred: [],
    });
  });
});

describe("encodeBody", () => {
  test("添付ファイルが無ければ JSON にする", () => {
    expect(encodeBody({ a: 1 }, [])).toStrictEqual({
      body: '{"a":1}',
      headers: { "content-type": "application/json" },
    });
  });

  test("添付ファイルがあれば payload_json と files[n] の multipart/form-data にする", async () => {
    const encoded = encodeBody({ attachments: [{ id: 0, filename: "a.txt" }] }, [
      { name: "a.txt", data: "hello" },
      { name: "b.bin", data: new Uint8Array([1, 2, 3]) },
    ]);
    assert(encoded.body instanceof FormData);
    const first = encoded.body.get("files[0]");
    const second = encoded.body.get("files[1]");
    assert(first instanceof File && second instanceof File);

    expect({
      headers: encoded.headers,
      payload: encoded.body.get("payload_json"),
      first: [first.name, await first.text()],
      second: [second.name, [...new Uint8Array(await second.arrayBuffer())]],
    }).toStrictEqual({
      // content-type は境界の文字列を含むので fetch に付けさせる
      headers: {},
      payload: '{"attachments":[{"id":0,"filename":"a.txt"}]}',
      first: ["a.txt", "hello"],
      second: ["b.bin", [1, 2, 3]],
    });
  });
});

describe("toBlob", () => {
  test("Blob・ArrayBuffer・Uint8Array・文字列を Blob にする", async () => {
    const blob = new Blob(["x"], { type: "image/png" });
    const data: readonly MessageFileData[] = [
      new TextEncoder().encode("u8").slice().buffer,
      new TextEncoder().encode("view"),
      "text",
    ];
    const texts = await Promise.all(data.map((item) => toBlob(item).text()));

    expect({ same: toBlob(blob) === blob, texts }).toStrictEqual({
      same: true,
      texts: ["u8", "view", "text"],
    });
  });
});
