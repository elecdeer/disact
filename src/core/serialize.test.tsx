import type { APIFileComponent } from "discord-api-types/v10";
import { describe, expect, test } from "vite-plus/test";
import {
  ActionRow,
  Button,
  ChannelSelect,
  Collapsible,
  CollapsibleItem,
  Container,
  File,
  MediaGallery,
  MediaGalleryItem,
  MentionableSelect,
  MenuGroup,
  MenuItem,
  Message,
  Option,
  OverflowMenu,
  Raw,
  RoleSelect,
  Section,
  Separator,
  StringSelect,
  TextDisplay,
  Thumbnail,
  UserSelect,
} from "../index.ts";
import type { DisactNode } from "./element.ts";
import type { HostNode } from "./host.ts";
import { mdText } from "./markdown.ts";
import { renderToTree } from "./renderer.ts";
import { serializeMessage } from "./serialize.ts";

/**
 * テスト用に、位置とイベント名から custom_id を作る。
 */
const pathCustomId = (node: HostNode, event: string): string => {
  return `${node.path.map((segment) => segment.id).join("/")}#${event}`;
};

/**
 * JSX を描画してメッセージの JSON にする。
 */
const toMessage = async (node: DisactNode) => {
  return serializeMessage(await renderToTree(node), { customId: pathCustomId });
};

describe("serializeMessage", () => {
  test("Components V2 のメッセージを組み立てる", async () => {
    const message = await toMessage(
      <Container accentColor={0x5865f2}>
        <TextDisplay>{mdText`## 設定`}</TextDisplay>
        <Section accessory={<Button style="primary">編集</Button>}>
          <TextDisplay>名前: *太郎*</TextDisplay>
        </Section>
        <Separator spacing="large" />
        <ActionRow>
          <Button style="success" emoji={{ name: "✅" }}>
            保存
          </Button>
          <Button style="link" url="https://example.com">
            ヘルプ
          </Button>
        </ActionRow>
      </Container>,
    );

    expect(message).toMatchInlineSnapshot(`
      {
        "allowed_mentions": {
          "parse": [],
        },
        "components": [
          {
            "accent_color": 5793266,
            "components": [
              {
                "content": "## 設定",
                "type": 10,
              },
              {
                "accessory": {
                  "custom_id": "0/1/@accessory/0#click",
                  "disabled": undefined,
                  "emoji": undefined,
                  "label": "編集",
                  "style": 1,
                  "type": 2,
                },
                "components": [
                  {
                    "content": "名前: \\*太郎\\*",
                    "type": 10,
                  },
                ],
                "type": 9,
              },
              {
                "divider": undefined,
                "spacing": 2,
                "type": 14,
              },
              {
                "components": [
                  {
                    "custom_id": "0/3/0#click",
                    "disabled": undefined,
                    "emoji": {
                      "name": "✅",
                    },
                    "label": "保存",
                    "style": 3,
                    "type": 2,
                  },
                  {
                    "disabled": undefined,
                    "emoji": undefined,
                    "label": "ヘルプ",
                    "style": 5,
                    "type": 2,
                    "url": "https://example.com",
                  },
                ],
                "type": 1,
              },
            ],
            "spoiler": undefined,
            "type": 17,
          },
        ],
        "flags": 32768,
      }
    `);
  });

  describe("Message", () => {
    test("ルートに Message が無ければ既定の設定で包む", async () => {
      const message = await toMessage(<TextDisplay>hi</TextDisplay>);

      expect({ flags: message.flags, allowed_mentions: message.allowed_mentions }).toStrictEqual({
        flags: 1 << 15,
        allowed_mentions: { parse: [] },
      });
    });

    test("ephemeral・通知抑制・メンション設定を反映する", async () => {
      const message = await toMessage(
        <Message ephemeral suppressNotifications allowedMentions={{ users: ["1"] }}>
          <TextDisplay>hi</TextDisplay>
        </Message>,
      );

      expect({ flags: message.flags, allowed_mentions: message.allowed_mentions }).toStrictEqual({
        flags: (1 << 15) | (1 << 6) | (1 << 12),
        allowed_mentions: { users: ["1"] },
      });
    });

    test("中身が空ならエラーにする", async () => {
      await expect(toMessage(null)).rejects.toThrowError("子の要素は 1 個以上必要です（0 個）");
    });

    test("files を指定すると添付ファイルを持ち、指定しなければ files を持たない", async () => {
      const image = new Blob(["png"], { type: "image/png" });
      const withFiles = await toMessage(
        <Message files={[{ name: "a.png", data: image, description: "画像" }]}>
          <File url="attachment://a.png" />
        </Message>,
      );
      const withEmpty = await toMessage(
        <Message files={[]}>
          <TextDisplay>hi</TextDisplay>
        </Message>,
      );

      expect({ withFiles: withFiles.files, withEmpty: "files" in withEmpty }).toStrictEqual({
        withFiles: [{ name: "a.png", data: image, description: "画像" }],
        withEmpty: false,
      });
    });

    test("添付ファイルの名前が重複したらエラーにする", async () => {
      await expect(
        toMessage(
          <Message
            files={[
              { name: "a.txt", data: "1" },
              { name: "a.txt", data: "2" },
            ]}
          >
            <TextDisplay>hi</TextDisplay>
          </Message>,
        ),
      ).rejects.toThrowError("添付ファイルの名前「a.txt」が重複しています");
    });

    test("添付ファイルの description は最大 1024 文字", async () => {
      await expect(
        toMessage(
          <Message files={[{ name: "a.txt", data: "1", description: "x".repeat(1025) }]}>
            <TextDisplay>hi</TextDisplay>
          </Message>,
        ),
      ).rejects.toThrowError("files の description は最大 1024 文字です（1025 文字）");
    });
  });

  describe("attachment:// の参照の検証", () => {
    /**
     * 開発時のチェックを有効にしてメッセージの JSON にする。
     */
    const toDevMessage = async (node: DisactNode) =>
      serializeMessage(await renderToTree(node), { customId: pathCustomId, dev: true });

    test("開発時は、files に無いファイルを参照していればエラーにする", async () => {
      await expect(
        toDevMessage(
          <Message files={[{ name: "a.png", data: "" }]}>
            <Section accessory={<Thumbnail url="attachment://a.png" />}>
              <TextDisplay>hi</TextDisplay>
            </Section>
            <MediaGallery>
              <MediaGalleryItem url="attachment://b.png" />
            </MediaGallery>
            <File url="attachment://c.zip" />
          </Message>,
        ),
      ).rejects.toThrowError(
        "attachment://b.png・attachment://c.zip で参照しているファイルが <Message files> にありません",
      );
    });

    test("Raw で書いた部品の参照も確かめ、本文の中の文字列は参照として扱わない", async () => {
      const raw: APIFileComponent = { type: 13, file: { url: "attachment://raw.zip" } };

      await expect(
        toDevMessage(
          <Message files={[{ name: "raw.zip", data: "" }]}>
            <TextDisplay>attachment://not-a-reference.png</TextDisplay>
            <Raw component={raw} />
          </Message>,
        ),
      ).resolves.toBeDefined();
      await expect(toDevMessage(<Raw component={raw} />)).rejects.toThrowError(
        "attachment://raw.zip で参照しているファイルが <Message files> にありません",
      );
    });

    test("開発時でなければ確かめない", async () => {
      await expect(toMessage(<File url="attachment://missing.zip" />)).resolves.toBeDefined();
    });
  });

  describe("Button", () => {
    test("ラベルは children を連結し、エスケープしない", async () => {
      const count = 3;

      const message = await toMessage(
        <ActionRow>
          <Button>+1 *({count})*</Button>
        </ActionRow>,
      );

      expect(message.components[0]).toMatchObject({
        components: [{ label: "+1 *(3)*", style: 2 }],
      });
    });

    test("premium ボタンは sku_id だけを送る", async () => {
      const message = await toMessage(
        <ActionRow>
          <Button style="premium" skuId="123" />
        </ActionRow>,
      );

      expect(message.components[0]).toStrictEqual({
        type: 1,
        components: [{ type: 2, style: 6, sku_id: "123", disabled: undefined }],
      });
    });

    test.each([
      [<Button>{"a".repeat(81)}</Button>, "ラベル は最大 80 文字です（81 文字）"],
      [<Button />, "ラベルか emoji のどちらかが必要です"],
      [
        <Button style="link" url={`https://example.com/${"a".repeat(512)}`}>
          x
        </Button>,
        "url は最大 512 文字です（532 文字）",
      ],
    ])("不正な props はエラーにする: %#", async (button, message) => {
      await expect(toMessage(<ActionRow>{button}</ActionRow>)).rejects.toThrowError(
        `ActionRow[0] > Button[0]: ${message}`,
      );
    });
  });

  describe("ActionRow", () => {
    test("ボタンは最大 5 個まで", async () => {
      const buttons = Array.from({ length: 6 }, (_, i) => <Button key={i}>{i}</Button>);

      await expect(toMessage(<ActionRow>{buttons}</ActionRow>)).rejects.toThrowError(
        "ActionRow[0]: 子の要素は最大 5 個です（6 個）",
      );
    });

    test("セレクトメニューと他の要素は同じ行に置けない", async () => {
      await expect(
        toMessage(
          <ActionRow>
            <UserSelect />
            <Button>x</Button>
          </ActionRow>,
        ),
      ).rejects.toThrowError(
        "ActionRow[0]: セレクトメニューを置いた ActionRow には、他の要素を置けません",
      );
    });

    test("置けない要素を置くと、置ける要素を示してエラーにする", async () => {
      await expect(
        toMessage(
          <ActionRow>
            <TextDisplay>x</TextDisplay>
          </ActionRow>,
        ),
      ).rejects.toThrowError(
        "ActionRow[0] > TextDisplay[0]: ActionRow の中には TextDisplay を置けません（置けるのは Button / OverflowMenu / StringSelect / UserSelect / RoleSelect / MentionableSelect / ChannelSelect / Raw）",
      );
    });
  });

  describe("StringSelect", () => {
    test("value に含まれる選択肢を選択状態にする", async () => {
      const message = await toMessage(
        <ActionRow>
          <StringSelect placeholder="色" maxValues={2} value={["red"]}>
            <Option value="red" description="赤い">
              赤
            </Option>
            <Option value="blue">青</Option>
          </StringSelect>
        </ActionRow>,
      );

      expect(message.components[0]).toStrictEqual({
        type: 1,
        components: [
          {
            type: 3,
            custom_id: "0/0/0#select",
            options: [
              {
                label: "赤",
                value: "red",
                description: "赤い",
                emoji: undefined,
                default: true,
              },
              { label: "青", value: "blue", description: undefined, emoji: undefined },
            ],
            placeholder: "色",
            min_values: undefined,
            max_values: 2,
            disabled: undefined,
          },
        ],
      });
    });

    test.each([
      [
        <StringSelect>
          <Option value="a">a</Option>
          <Option value="a">b</Option>
        </StringSelect>,
        "Option の value が重複しています: a",
      ],
      [
        <StringSelect maxValues={3}>
          <Option value="a">a</Option>
        </StringSelect>,
        "maxValues（3）が選択肢の数（1）を超えています",
      ],
      [
        <StringSelect minValues={2} maxValues={1}>
          <Option value="a">a</Option>
        </StringSelect>,
        "minValues（2）が maxValues（1）を超えています",
      ],
      [<StringSelect />, "子の要素は 1 個以上必要です（0 個）"],
    ])("不正な props はエラーにする: %#", async (select, message) => {
      await expect(toMessage(<ActionRow>{select}</ActionRow>)).rejects.toThrowError(
        `ActionRow[0] > StringSelect[0] > StringSelect[0]: ${message}`,
      );
    });
  });

  describe("自動で選択肢が入るセレクトメニュー", () => {
    test("value を default_values にする", async () => {
      const message = await toMessage(
        <>
          <ActionRow>
            <UserSelect value={["1"]} />
          </ActionRow>
          <ActionRow>
            <RoleSelect value={["2"]} />
          </ActionRow>
          <ActionRow>
            <MentionableSelect
              maxValues={2}
              value={[
                { id: "1", type: "user" },
                { id: "2", type: "role" },
              ]}
            />
          </ActionRow>
          <ActionRow>
            <ChannelSelect value={["3"]} channelTypes={[0]} />
          </ActionRow>
        </>,
      );

      expect(
        message.components.map((row) =>
          row.type === 1 ? row.components.map((c) => ({ type: c.type, ...pick(c) })) : [],
        ),
      ).toStrictEqual([
        [{ type: 5, default_values: [{ id: "1", type: "user" }] }],
        [{ type: 6, default_values: [{ id: "2", type: "role" }] }],
        [
          {
            type: 7,
            default_values: [
              { id: "1", type: "user" },
              { id: "2", type: "role" },
            ],
          },
        ],
        [{ type: 8, default_values: [{ id: "3", type: "channel" }], channel_types: [0] }],
      ]);
    });

    test("選択中の値が maxValues を超えるとエラーにする", async () => {
      await expect(
        toMessage(
          <ActionRow>
            <UserSelect value={["1", "2"]} />
          </ActionRow>,
        ),
      ).rejects.toThrowError("選択中の値（2 個）が maxValues（1）を超えています");
    });
  });

  describe("表示系", () => {
    test("Thumbnail・MediaGallery・File を組み立てる", async () => {
      const message = await toMessage(
        <>
          <Section accessory={<Thumbnail url="https://example.com/t.png" description="alt" />}>
            <TextDisplay>t</TextDisplay>
          </Section>
          <MediaGallery>
            <MediaGalleryItem url="https://example.com/a.png" spoiler />
          </MediaGallery>
          <File url="attachment://report.pdf" />
        </>,
      );

      expect(message.components).toStrictEqual([
        {
          type: 9,
          components: [{ type: 10, content: "t" }],
          accessory: {
            type: 11,
            media: { url: "https://example.com/t.png" },
            description: "alt",
            spoiler: undefined,
            size: undefined,
          },
        },
        {
          type: 12,
          items: [
            { media: { url: "https://example.com/a.png" }, description: undefined, spoiler: true },
          ],
        },
        { type: 13, file: { url: "attachment://report.pdf" }, spoiler: undefined },
      ]);
    });

    test("TextDisplay の子には、書式でない要素は置けない", async () => {
      await expect(
        toMessage(
          <TextDisplay>
            説明 <Button>押す</Button>
          </TextDisplay>,
        ),
      ).rejects.toThrowError(
        "Button は TextDisplay の中に置けません。置けるのは文字列と書式（<b>・<ul>・<Mention> など）だけです",
      );
    });

    test("Section の accessory が無ければエラーにする", async () => {
      await expect(
        toMessage(
          // accessory を渡し忘れた場合を想定し、型エラーを避けるために null を渡す
          <Section accessory={null as never}>
            <TextDisplay>x</TextDisplay>
          </Section>,
        ),
      ).rejects.toThrowError("Section[0]: accessory には要素を 1 つだけ指定してください（0 個）");
    });

    test("Container の accentColor の範囲を検証する", async () => {
      await expect(
        toMessage(
          <Container accentColor={0x1000000}>
            <TextDisplay>x</TextDisplay>
          </Container>,
        ),
      ).rejects.toThrowError(
        "Container[0]: accentColor は 0x000000〜0xFFFFFF の整数です（16777216）",
      );
    });
  });

  describe("Thumbnail", () => {
    test("size を数値にする", async () => {
      const message = await toMessage(
        <Section accessory={<Thumbnail url="https://example.com/t.png" size="mediumResponsive" />}>
          <TextDisplay>t</TextDisplay>
        </Section>,
      );

      expect(message.components[0]).toMatchObject({ accessory: { type: 11, size: 2 } });
    });
  });

  describe("OverflowMenu", () => {
    test("グループと項目を組み立て、ボタンと同じ行に置ける", async () => {
      const message = await toMessage(
        <ActionRow>
          <Button>警告</Button>
          <OverflowMenu>
            <MenuGroup label="追加の操作">
              <MenuItem description="サーバーから外す">キック</MenuItem>
              <MenuItem style="danger" emoji={{ name: "🔨" }}>
                BAN
              </MenuItem>
            </MenuGroup>
            <MenuGroup>
              <MenuItem style="link" url="https://example.com/history" disabled>
                履歴
              </MenuItem>
            </MenuGroup>
          </OverflowMenu>
        </ActionRow>,
      );

      expect(message.components).toStrictEqual([
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 2,
              label: "警告",
              emoji: undefined,
              disabled: undefined,
              custom_id: "0/0#click",
            },
            {
              type: 25,
              groups: [
                {
                  label: "追加の操作",
                  components: [
                    {
                      type: 26,
                      style: 1,
                      label: "キック",
                      description: "サーバーから外す",
                      emoji: undefined,
                      disabled: undefined,
                      custom_id: "0/1/0/0#click",
                    },
                    {
                      type: 26,
                      style: 2,
                      label: "BAN",
                      description: undefined,
                      emoji: { name: "🔨" },
                      disabled: undefined,
                      custom_id: "0/1/0/1#click",
                    },
                  ],
                },
                {
                  label: undefined,
                  components: [
                    {
                      type: 26,
                      style: 3,
                      label: "履歴",
                      description: undefined,
                      emoji: undefined,
                      disabled: true,
                      url: "https://example.com/history",
                    },
                  ],
                },
              ],
            },
          ],
        },
      ]);
    });

    test("MenuItem を直接置くと 1 つのグループにまとめ、Section の accessory にも置ける", async () => {
      const message = await toMessage(
        <Section
          accessory={
            <OverflowMenu>
              <MenuItem>編集</MenuItem>
              <MenuItem>削除</MenuItem>
            </OverflowMenu>
          }
        >
          <TextDisplay>t</TextDisplay>
        </Section>,
      );

      expect(message.components[0]).toMatchObject({
        accessory: {
          type: 25,
          groups: [{ components: [{ label: "編集" }, { label: "削除" }] }],
        },
      });
    });

    test("MenuGroup と MenuItem を並べて置くとエラーにする", async () => {
      await expect(
        toMessage(
          <ActionRow>
            <OverflowMenu>
              <MenuItem>a</MenuItem>
              <MenuGroup>
                <MenuItem>b</MenuItem>
              </MenuGroup>
            </OverflowMenu>
          </ActionRow>,
        ),
      ).rejects.toThrowError("MenuGroup と MenuItem を並べて置けません");
    });

    test("項目は合わせて 8 個まで", async () => {
      const group = (key: number) => (
        <MenuGroup key={key}>
          {Array.from({ length: 3 }, (_, i) => (
            <MenuItem key={i}>{i}</MenuItem>
          ))}
        </MenuGroup>
      );

      await expect(
        toMessage(
          <ActionRow>
            <OverflowMenu>{[group(0), group(1), group(2)]}</OverflowMenu>
          </ActionRow>,
        ),
      ).rejects.toThrowError(
        "ActionRow[0] > OverflowMenu[0]: MenuItem は合わせて最大 8 個です（9 個）",
      );
    });

    test("セレクトメニューと同じ行には置けない", async () => {
      await expect(
        toMessage(
          <ActionRow>
            <UserSelect />
            <OverflowMenu>
              <MenuItem>a</MenuItem>
            </OverflowMenu>
          </ActionRow>,
        ),
      ).rejects.toThrowError("セレクトメニューを置いた ActionRow には、他の要素を置けません");
    });

    test("項目のラベルが無ければエラーにする", async () => {
      await expect(
        toMessage(
          <ActionRow>
            <OverflowMenu>
              <MenuItem emoji={{ name: "✅" }} />
            </OverflowMenu>
          </ActionRow>,
        ),
      ).rejects.toThrowError("MenuItem[0]: ラベルが必要です");
    });
  });

  describe("Collapsible", () => {
    test("項目と中身を組み立て、Container の中にも置ける", async () => {
      const message = await toMessage(
        <Container>
          <Collapsible>
            <CollapsibleItem label="新機能" description="v3.5" expanded>
              <TextDisplay>ヒーローを追加</TextDisplay>
            </CollapsibleItem>
            <CollapsibleItem label="修正">
              <TextDisplay>バグを修正</TextDisplay>
              <Separator />
            </CollapsibleItem>
          </Collapsible>
        </Container>,
      );

      expect(message.components).toStrictEqual([
        {
          type: 17,
          accent_color: undefined,
          spoiler: undefined,
          components: [
            {
              type: 24,
              items: [
                {
                  label: "新機能",
                  description: "v3.5",
                  expanded: true,
                  components: [{ type: 10, content: "ヒーローを追加" }],
                },
                {
                  label: "修正",
                  description: undefined,
                  expanded: undefined,
                  components: [
                    { type: 10, content: "バグを修正" },
                    { type: 14, divider: undefined, spacing: undefined },
                  ],
                },
              ],
            },
          ],
        },
      ]);
    });

    test("Collapsible の中に Collapsible は置けない", async () => {
      await expect(
        toMessage(
          <Collapsible>
            <CollapsibleItem label="外">
              <Collapsible>
                <CollapsibleItem label="中">
                  <TextDisplay>x</TextDisplay>
                </CollapsibleItem>
              </Collapsible>
            </CollapsibleItem>
          </Collapsible>,
        ),
      ).rejects.toThrowError("CollapsibleItem の中には Collapsible を置けません");
    });

    test("項目の中身が空ならエラーにする", async () => {
      await expect(
        toMessage(
          <Collapsible>
            <CollapsibleItem label="空" />
          </Collapsible>,
        ),
      ).rejects.toThrowError(
        "Collapsible[0] > CollapsibleItem[0]: 子の要素は 1 個以上必要です（0 個）",
      );
    });
  });

  describe("上限", () => {
    test("コンポーネントは入れ子も含めて 40 個まで", async () => {
      const rows = Array.from({ length: 7 }, (_, row) => (
        <ActionRow key={row}>
          {Array.from({ length: 5 }, (_, i) => (
            <Button key={i}>{i}</Button>
          ))}
        </ActionRow>
      ));

      await expect(toMessage(rows)).rejects.toThrowError(
        "コンポーネントは入れ子も含めて最大 40 個です（42 個）",
      );
    });

    test("Collapsible の項目と OverflowMenu のグループは数えず、その中の部品は数える", async () => {
      // Collapsible 1 + 中身の TextDisplay 30 + ActionRow 1 + OverflowMenu 1 + 項目 8 = 41 個
      const texts = Array.from({ length: 30 }, (_, i) => <TextDisplay key={i}>{i}</TextDisplay>);
      const items = Array.from({ length: 8 }, (_, i) => <MenuItem key={i}>{i}</MenuItem>);

      await expect(
        toMessage(
          <>
            <Collapsible>
              <CollapsibleItem label="a">{texts.slice(0, 15)}</CollapsibleItem>
              <CollapsibleItem label="b">{texts.slice(15)}</CollapsibleItem>
            </Collapsible>
            <ActionRow>
              <OverflowMenu>{items}</OverflowMenu>
            </ActionRow>
          </>,
        ),
      ).rejects.toThrowError("コンポーネントは入れ子も含めて最大 40 個です（41 個）");
    });

    test("custom_id が 100 文字を超えるとエラーにする", async () => {
      const tree = await renderToTree(
        <ActionRow>
          <Button>x</Button>
        </ActionRow>,
      );

      expect(() => serializeMessage(tree, { customId: () => "a".repeat(101) })).toThrowError(
        "ActionRow[0] > Button[0]: custom_id は 1〜100 文字です（101 文字）",
      );
    });
  });

  describe("Raw", () => {
    test("JSON をそのまま出力し、コンポーネント数にも数える", async () => {
      const message = await toMessage(
        <>
          <Raw component={{ type: 14, divider: false }} />
          <ActionRow>
            <Raw component={{ type: 2, style: 2, custom_id: "raw", label: "raw" }} />
          </ActionRow>
        </>,
      );

      expect(message.components).toStrictEqual([
        { type: 14, divider: false },
        { type: 1, components: [{ type: 2, style: 2, custom_id: "raw", label: "raw" }] },
      ]);
    });
  });
});

/**
 * セレクトメニューの JSON から、検証したいフィールドだけを取り出す。
 */
const pick = (component: object): Record<string, unknown> => {
  return Object.fromEntries(
    Object.entries(component).filter(
      ([key, value]) =>
        (key === "default_values" || key === "channel_types") && value !== undefined,
    ),
  );
};
