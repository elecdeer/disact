import { describe, expect, test } from "vite-plus/test";
import { contentTypeOf, parseRequestBody } from "./api-body.ts";

describe("parseRequestBody", () => {
  test("JSON の body を読む", async () => {
    const request = new Request("http://simulator/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"content":"hi"}',
    });

    expect(await parseRequestBody(request)).toStrictEqual({ json: { content: "hi" }, files: [] });
  });

  test("multipart/form-data の payload_json と files[n] を読む", async () => {
    const form = new FormData();
    form.append("payload_json", JSON.stringify({ attachments: [{ id: 0, filename: "a.png" }] }));
    form.append("files[0]", new Blob([new Uint8Array([1, 2])]), "a.png");
    const request = new Request("http://simulator/", { method: "POST", body: form });

    expect(await parseRequestBody(request)).toStrictEqual({
      json: { attachments: [{ id: 0, filename: "a.png" }] },
      files: [
        { index: 0, filename: "a.png", contentType: "image/png", data: new Uint8Array([1, 2]) },
      ],
    });
  });
});

describe("contentTypeOf", () => {
  test("指定が無ければ拡張子から推定し、分からなければ application/octet-stream にする", () => {
    expect([
      contentTypeOf("image/gif", "a.png"),
      contentTypeOf("", "photo.JPG"),
      contentTypeOf("", "archive.zip"),
    ]).toStrictEqual(["image/gif", "image/jpeg", "application/octet-stream"]);
  });
});
