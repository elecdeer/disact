import { assert, describe, expect, test } from "vite-plus/test";
import type { MessageFileData } from "../core/components/message.ts";
import {
  applyReuse,
  createAttachmentTracker,
  encodeBody,
  fileBlob,
  messageAttachments,
  prepareUploads,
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
      { name: "a.txt", blob: new Blob(["hello"]) },
      { name: "b.bin", blob: new Blob([new Uint8Array([1, 2, 3])]) },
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

describe("applyReuse", () => {
  test("reuse を指定し、同じ名前の添付があるファイルだけを既存の id で残す", () => {
    const files = [
      { name: "kept.png", data: "a", description: "残す", reuse: true },
      { name: "new.png", data: "b", reuse: true },
      { name: "plain.png", data: "c" },
    ];
    const existing = new Map([
      ["kept.png", "111"],
      ["plain.png", "222"],
    ]);

    const result = applyReuse({ components: [], files }, existing);

    expect(result).toStrictEqual({
      components: [],
      attachments: [{ id: "111", filename: "kept.png", description: "残す" }],
      files: [files[1], files[2]],
    });
  });

  test("使い回すものが無ければそのまま返す", () => {
    const data = { files: [{ name: "a.png", data: "a", reuse: true }] };

    expect(applyReuse(data, new Map())).toBe(data);
  });

  test("splitFiles は、残す添付に続けてアップロードするファイルを files[n] の n で並べる", () => {
    const data = applyReuse(
      {
        files: [
          { name: "kept.png", data: "a", reuse: true },
          { name: "new.png", data: "b" },
        ],
      },
      new Map([["kept.png", "111"]]),
    );

    expect(splitFiles(data).data.attachments).toStrictEqual([
      { id: "111", filename: "kept.png", description: undefined },
      { id: 0, filename: "new.png", description: undefined },
    ]);
  });
});

describe("createAttachmentTracker", () => {
  test("返されたメッセージの添付を覚え、返されなければ使い回した添付だけを覚える", () => {
    const tracker = createAttachmentTracker([{ id: "1", filename: "a.png" }]);
    const initial = new Map(tracker.existing());

    tracker.record(undefined, undefined);
    const unchanged = new Map(tracker.existing());
    tracker.record(
      [
        { id: "1", filename: "a.png" },
        { id: 0, filename: "b.png" },
      ],
      undefined,
    );
    const withoutReturned = new Map(tracker.existing());
    tracker.record(undefined, [{ id: "9", filename: "b.png" }]);

    expect({
      initial,
      unchanged,
      withoutReturned,
      returned: new Map(tracker.existing()),
    }).toStrictEqual({
      initial: new Map([["a.png", "1"]]),
      unchanged: new Map([["a.png", "1"]]),
      // 新しくアップロードした b.png は id が分からないので覚えない
      withoutReturned: new Map([["a.png", "1"]]),
      returned: new Map([["b.png", "9"]]),
    });
  });
});

describe("fileBlob / prepareUploads", () => {
  test("中身が関数なら呼んだ結果を使う", async () => {
    const uploads = await prepareUploads([
      { name: "lazy.txt", data: async () => "lazy" },
      { name: "plain.txt", data: "plain" },
    ]);

    expect({
      names: uploads.map((upload) => upload.name),
      texts: await Promise.all(uploads.map((upload) => upload.blob.text())),
      direct: await (await fileBlob(() => new Uint8Array([104, 105]))).text(),
    }).toStrictEqual({ names: ["lazy.txt", "plain.txt"], texts: ["lazy", "plain"], direct: "hi" });
  });
});

describe("messageAttachments", () => {
  test("attachments と、部品のメディアの attachment_id の両方から添付を集める", () => {
    // 本物の Discord が返した Components V2 のメッセージの形（attachments は空で、id は部品の中にある）
    const message = {
      attachments: [{ id: "1", filename: "listed.png" }],
      components: [
        {
          type: 17,
          components: [
            {
              type: 13,
              name: "dice.csv",
              file: {
                attachment_id: "2",
                id: "999",
                url: "https://cdn.discordapp.com/attachments/10/2/dice.csv?ex=1&hm=2",
              },
            },
            {
              type: 12,
              items: [
                {
                  media: {
                    attachment_id: "3",
                    url: "https://cdn.discordapp.com/attachments/10/3/%E7%94%BB%E5%83%8F.png",
                  },
                },
              ],
            },
            // 外部の URL のメディアは添付ではない
            { type: 11, media: { url: "https://example.com/a.png" } },
          ],
        },
      ],
    };

    expect(messageAttachments(message)).toStrictEqual([
      { id: "1", filename: "listed.png" },
      { id: "2", filename: "dice.csv" },
      { id: "3", filename: "画像.png" },
    ]);
  });

  test("メッセージでなければ undefined を返す", () => {
    expect([messageAttachments(undefined), messageAttachments({ id: "1" })]).toStrictEqual([
      undefined,
      undefined,
    ]);
  });
});
