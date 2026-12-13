import type { APIAttachment } from "discord-api-types/v10";
import { describe, expect, expectTypeOf, test, vi } from "vite-plus/test";
import type {
  SelectedChannel,
  SelectedMentionable,
  SelectedRole,
  SelectedUser,
} from "../core/event.ts";
import { ActionRow, Button, Modal, Option, TextDisplay, useState } from "../index.ts";
import { createDisact } from "../runtime/app.ts";
import { defineView } from "../runtime/view.ts";
import { createTestSession } from "../testing/index.ts";
import { renderToTree } from "../core/renderer.ts";
import { serializeModal } from "../core/serialize.ts";
import { defineModal, fieldsFor } from "./define-modal.ts";
import type { StandardSchemaV1 } from "./standard-schema.ts";
import { useModal } from "./use-modal.ts";

interface RenameValues {
  name: string;
  note: string | undefined;
}

const Rename = defineModal<{ current: string }, RenameValues>(
  "rename",
  ({ current }, { TextInput }) => (
    <Modal title="名前を変更">
      <TextDisplay>対象: {current}</TextDisplay>
      <TextInput name="name" label="新しい名前" defaultValue={current} maxLength={32} />
      <TextInput name="note" label="メモ" style="paragraph" required={false} />
    </Modal>
  ),
);

/**
 * 名前を表示し、ボタンから Rename の modal を開く view を作る。
 */
const createItemView = (onSubmit: (values: RenameValues) => string | undefined = () => undefined) =>
  defineView("item", () => {
    const [name, setName] = useState("りんご");
    const rename = useModal(Rename, {
      onSubmit: (values, props, { reject }) => {
        const error = onSubmit(values);
        if (error !== undefined) return reject(error);
        setName(`${values.name}（旧: ${props.current}）`);
      },
    });
    return (
      <>
        <TextDisplay>{name}</TextDisplay>
        <ActionRow>
          <Button onClick={() => rename.open({ current: name })}>編集</Button>
        </ActionRow>
      </>
    );
  });

describe("useModal", () => {
  test("ボタンで modal を開き、submit した値で state を更新する", async () => {
    const Item = createItemView();
    const app = createDisact({ views: [Item] });
    const session = await createTestSession(app, Item, {});

    const opened = await session.click("編集");
    const modal = session.modal;
    const submitted = await session.submitModal({ name: "みかん" });

    expect({
      openedType: opened.response?.type,
      modal: { ...modal, custom_id: modal?.custom_id.startsWith("d3i:item:0") },
      submittedType: submitted.response?.type,
      texts: session.texts(),
      modalAfterSubmit: session.modal,
    }).toMatchInlineSnapshot(`
      {
        "modal": {
          "components": [
            {
              "content": "対象: りんご",
              "type": 10,
            },
            {
              "component": {
                "custom_id": "name",
                "max_length": 32,
                "min_length": undefined,
                "placeholder": undefined,
                "required": undefined,
                "style": 1,
                "type": 4,
                "value": "りんご",
              },
              "description": undefined,
              "label": "新しい名前",
              "type": 18,
            },
            {
              "component": {
                "custom_id": "note",
                "max_length": undefined,
                "min_length": undefined,
                "placeholder": undefined,
                "required": false,
                "style": 2,
                "type": 4,
                "value": undefined,
              },
              "description": undefined,
              "label": "メモ",
              "type": 18,
            },
          ],
          "custom_id": true,
          "title": "名前を変更",
        },
        "modalAfterSubmit": undefined,
        "openedType": 9,
        "submittedType": 7,
        "texts": [
          "みかん（旧: りんご）",
        ],
      }
    `);
  });

  test("空のテキストは undefined として渡す", async () => {
    const onSubmit = vi.fn(() => undefined);
    const Item = createItemView(onSubmit);
    const app = createDisact({ views: [Item] });
    const session = await createTestSession(app, Item, {});
    await session.click("編集");

    await session.submitModal({ name: "みかん", note: "" });

    expect(onSubmit).toHaveBeenCalledWith({ name: "みかん", note: undefined });
  });

  test("reject したら理由を本人にだけ返し、state は変えない", async () => {
    const Item = createItemView((values) =>
      values.name === "NG" ? "その名前は使えません" : undefined,
    );
    const app = createDisact({ views: [Item] });
    const session = await createTestSession(app, Item, {});
    await session.click("編集");

    const { response } = await session.submitModal({ name: "NG" });

    expect({ response, texts: session.texts() }).toStrictEqual({
      response: {
        type: 4,
        data: { content: "その名前は使えません", flags: 64, allowed_mentions: { parse: [] } },
      },
      texts: ["りんご"],
    });
  });

  test("schema を指定すると submit された値を検証する", async () => {
    const schema: StandardSchemaV1<unknown, { name: string }> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value) => {
          const name =
            typeof value === "object" && value !== null && "name" in value ? value.name : undefined;
          return typeof name === "string" && name.length >= 2
            ? { value: { name } }
            : { issues: [{ message: "名前は 2 文字以上にしてください" }] };
        },
      },
    };
    const Validated = defineModal<Record<string, never>, { name: string }>(
      "validated",
      (_, { TextInput }) => (
        <Modal title="検証">
          <TextInput name="name" label="名前" />
        </Modal>
      ),
      { schema },
    );
    const onSubmit = vi.fn();
    const View = defineView("validated-view", () => {
      const modal = useModal(Validated, { onSubmit });
      return (
        <ActionRow>
          <Button onClick={() => modal.open({})}>開く</Button>
        </ActionRow>
      );
    });
    const app = createDisact({ views: [View] });
    const session = await createTestSession(app, View, {});
    await session.click("開く");

    const rejected = await session.submitModal({ name: "a" });
    await session.click("開く");
    await session.submitModal({ name: "ab" });

    expect({
      rejected: rejected.response?.type === 4 ? rejected.response.data.content : undefined,
      calls: onSubmit.mock.calls.map(([values]) => values),
    }).toStrictEqual({ rejected: "名前は 2 文字以上にしてください", calls: [{ name: "ab" }] });
  });

  test("flush した後に open するとエラーにする", async () => {
    const onError = vi.fn();
    const View = defineView("late-open", () => {
      const modal = useModal(Rename, { onSubmit: () => {} });
      return (
        <ActionRow>
          <Button
            onClick={async (event) => {
              await event.flush();
              modal.open({ current: "x" });
            }}
          >
            開く
          </Button>
        </ActionRow>
      );
    });
    const app = createDisact({ views: [View], onError });
    const session = await createTestSession(app, View, {});

    const { response } = await session.click("開く");
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());

    expect({
      initial: response?.type,
      error: String(onError.mock.calls[0]?.[0]),
    }).toStrictEqual({
      initial: 7,
      error:
        "DisactError: modal は最初の応答でしか開けません。flush した後や、処理が遅れて自動で defer した後には open できません",
    });
  });

  test("開発時は、modal に無い入力欄の値を読むとエラーにする", async () => {
    const Missing = defineModal<Record<string, never>, { name: string; age: string }>(
      "missing",
      (_, { TextInput }) => (
        <Modal title="入力">
          <TextInput name="name" label="名前" />
        </Modal>
      ),
    );
    const onError = vi.fn();
    const View = defineView("missing-view", () => {
      const modal = useModal(Missing, { onSubmit: (values) => void values.age });
      return (
        <ActionRow>
          <Button onClick={() => modal.open({})}>開く</Button>
        </ActionRow>
      );
    });
    const app = createDisact({ views: [View], dev: true, onError });
    const session = await createTestSession(app, View, {});
    await session.click("開く");

    await session.submitModal({ name: "x" });

    expect(String(onError.mock.calls[0]?.[0])).toBe(
      "Error: modal に name が「age」の入力欄がありません。defineModal の入力欄を確認してください",
    );
  });
});

describe("入力欄の型", () => {
  interface Values {
    title: string;
    memo: string | undefined;
    tags: readonly string[];
    agree: boolean;
  }
  const { TextInput, StringSelect, Checkbox } = fieldsFor<Values>();

  test("name は値の型が合うキーに限られ、値が必須なら required: false にできない", () => {
    type TextInputProps = Parameters<typeof TextInput<"title">>[0];
    type OptionalTextInputProps = Parameters<typeof TextInput<"memo">>[0];

    expectTypeOf<Parameters<typeof TextInput>[0]["name"]>().toEqualTypeOf<"title" | "memo">();
    expectTypeOf<Parameters<typeof StringSelect>[0]["name"]>().toEqualTypeOf<"tags">();
    expectTypeOf<Parameters<typeof Checkbox>[0]["name"]>().toEqualTypeOf<"agree">();
    expectTypeOf<TextInputProps["required"]>().toEqualTypeOf<true | undefined>();
    expectTypeOf<OptionalTextInputProps["required"]>().toEqualTypeOf<false>();
  });
});

describe("serializeModal", () => {
  const {
    TextInput,
    StringSelect,
    UserSelect,
    RoleSelect,
    MentionableSelect,
    ChannelSelect,
    FileUpload,
    RadioGroup,
    CheckboxGroup,
    Checkbox,
  } = fieldsFor<{
    text: string;
    color: readonly string[];
    users: readonly SelectedUser[];
    roles: readonly SelectedRole[];
    mentions: readonly SelectedMentionable[];
    channels: readonly SelectedChannel[];
    files: readonly APIAttachment[];
    size: string | undefined;
    days: readonly string[];
    agree: boolean;
  }>();

  test("入力欄を Label で包んだ JSON にする", async () => {
    const modal = serializeModal(
      await renderToTree(
        <Modal title="全部">
          <StringSelect name="color" label="色" defaultValue={["red"]}>
            <Option value="red">赤</Option>
            <Option value="blue">青</Option>
          </StringSelect>
          <FileUpload name="files" label="ファイル" fileTypes={["image"]} maxValues={2} />
          <RadioGroup name="size" label="サイズ" required={false} defaultValue="m">
            <Option value="s">S</Option>
            <Option value="m">M</Option>
          </RadioGroup>
          <CheckboxGroup name="days" label="曜日">
            <Option value="mon">月</Option>
          </CheckboxGroup>
          <Checkbox name="agree" label="同意する" defaultValue />
        </Modal>,
      ),
    );

    expect(modal.components.map((c) => (c.type === 18 ? c.component : c))).toMatchInlineSnapshot(`
      [
        {
          "custom_id": "color",
          "max_values": undefined,
          "min_values": undefined,
          "options": [
            {
              "default": true,
              "description": undefined,
              "emoji": undefined,
              "label": "赤",
              "value": "red",
            },
            {
              "description": undefined,
              "emoji": undefined,
              "label": "青",
              "value": "blue",
            },
          ],
          "placeholder": undefined,
          "required": undefined,
          "type": 3,
        },
        {
          "custom_id": "files",
          "file_types": [
            "image",
          ],
          "max_values": 2,
          "min_values": undefined,
          "required": undefined,
          "type": 19,
        },
        {
          "custom_id": "size",
          "options": [
            {
              "default": undefined,
              "description": undefined,
              "label": "S",
              "value": "s",
            },
            {
              "default": true,
              "description": undefined,
              "label": "M",
              "value": "m",
            },
          ],
          "required": false,
          "type": 21,
        },
        {
          "custom_id": "days",
          "max_values": undefined,
          "min_values": undefined,
          "options": [
            {
              "default": undefined,
              "description": undefined,
              "label": "月",
              "value": "mon",
            },
          ],
          "required": undefined,
          "type": 22,
        },
        {
          "custom_id": "agree",
          "default": true,
          "type": 23,
        },
      ]
    `);
  });

  test("自動で選択肢を出すセレクトは、初期値を種類つきの default_values にする", async () => {
    const modal = serializeModal(
      await renderToTree(
        <Modal title="セレクト">
          <UserSelect name="users" label="ユーザー" defaultValue={["u1"]} />
          <RoleSelect name="roles" label="ロール" defaultValue={["r1"]} />
          <MentionableSelect
            name="mentions"
            label="メンション"
            maxValues={2}
            defaultValue={[
              { id: "u1", type: "user" },
              { id: "r1", type: "role" },
            ]}
          />
          <ChannelSelect
            name="channels"
            label="チャンネル"
            defaultValue={["c1"]}
            channelTypes={[0, 2]}
          />
        </Modal>,
      ),
    );

    expect(
      modal.components.map((c) =>
        c.type === 18 && "default_values" in c.component
          ? {
              type: c.component.type,
              default_values: c.component.default_values,
              channel_types: "channel_types" in c.component ? c.component.channel_types : undefined,
            }
          : c,
      ),
    ).toEqual([
      { type: 5, default_values: [{ id: "u1", type: "user" }], channel_types: undefined },
      { type: 6, default_values: [{ id: "r1", type: "role" }], channel_types: undefined },
      {
        type: 7,
        default_values: [
          { id: "u1", type: "user" },
          { id: "r1", type: "role" },
        ],
        channel_types: undefined,
      },
      { type: 8, default_values: [{ id: "c1", type: "channel" }], channel_types: [0, 2] },
    ]);
  });

  test.each([
    [
      <Modal title="重複">
        <TextInput name="text" label="a" />
        <TextInput name="text" label="b" />
      </Modal>,
      "Modal[0]: 入力欄の name が重複しています: text",
    ],
    [
      <Modal title={"x".repeat(46)}>
        <TextInput name="text" label="a" />
      </Modal>,
      "Modal[0]: title は最大 45 文字です（46 文字）",
    ],
    [<TextDisplay>x</TextDisplay>, "modal の描画結果は <Modal> 要素 1 つにしてください"],
    [
      <Modal title="多すぎ">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <TextDisplay key={i}>{i}</TextDisplay>
        ))}
      </Modal>,
      "Modal[0]: 子の要素は最大 5 個です（6 個）",
    ],
    [
      <Modal title="置けない">
        <UserSelect name="users" label="ユーザー" />
        <ActionRow>
          <Button>x</Button>
        </ActionRow>
      </Modal>,
      "ActionRow[1]: Modal の中には ActionRow を置けません",
    ],
  ])("不正な modal はエラーにする: %#", async (element, message) => {
    await expect(async () => serializeModal(await renderToTree(element))).rejects.toThrowError(
      message,
    );
  });
});
