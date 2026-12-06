import { describe, expect, test } from "vite-plus/test";
import { attachmentIdOf, withDiscordAttachments } from "./attachments.ts";

describe("withDiscordAttachments", () => {
  const used = { name: "a.csv", data: "a" };
  const unused = { name: "b.txt", data: "b" };

  test("Components V2 では、参照している添付を部品の attachment_id にし、attachments に入れない", () => {
    const result = withDiscordAttachments(
      { flags: 1 << 15, components: [{ type: 13, file: { url: "attachment://a.csv" } }] },
      [used, unused],
    );

    expect({
      components: result.components,
      attachments: result.attachments.map((attachment) => attachment.filename),
    }).toStrictEqual({
      components: [
        {
          type: 13,
          file: {
            url: `https://cdn.discordapp.com/attachments/200000000000000001/${attachmentIdOf(used)}/a.csv`,
            proxy_url: `https://media.discordapp.net/attachments/200000000000000001/${attachmentIdOf(used)}/a.csv`,
            attachment_id: attachmentIdOf(used),
          },
        },
      ],
      attachments: ["b.txt"],
    });
  });

  test("Components V2 でなければ、すべて attachments に入れる", () => {
    const result = withDiscordAttachments({ components: [] }, [used, unused]);

    expect(result.attachments.map((attachment) => attachment.id)).toStrictEqual([
      attachmentIdOf(used),
      attachmentIdOf(unused),
    ]);
  });
});
