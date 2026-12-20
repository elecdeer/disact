import { describe, expect, test, vi } from "vite-plus/test";
import {
  ActionRow,
  Button,
  MentionableSelect,
  MenuGroup,
  MenuItem,
  Option,
  OverflowMenu,
  StringSelect,
  TextDisplay,
  UserSelect,
  useState,
} from "../../index.ts";
import { defineView } from "../../runtime/view.ts";
import { TEST_USER } from "../../testing/index.ts";
import { renderView } from "../../testing/render-view.ts";

const OTHER_USER = { ...TEST_USER, id: "100000000000000002", username: "other" };

/**
 * 部品の JSON から、最初の自動で選択肢が入るセレクトメニューの default_values を探す。
 */
const defaultValuesOf = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = defaultValuesOf(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  if ("type" in value && [5, 6, 7, 8].includes(Number(value.type))) {
    return "default_values" in value ? value.default_values : null;
  }
  return "components" in value ? defaultValuesOf(value.components) : undefined;
};

/**
 * StringSelect で選択中の値を返す。
 */
const selectedValues = (options: readonly { value: string; selected: boolean }[]): string[] =>
  options.filter((option) => option.selected).map((option) => option.value);

describe("StringSelect", () => {
  test("value を省略すると、描画し直した後も直前の選択を保持する", async () => {
    const onSelect = vi.fn();
    const View = defineView("uncontrolled-string", () => {
      const [count, setCount] = useState(0);
      return (
        <>
          <TextDisplay>回数: {count}</TextDisplay>
          <ActionRow>
            <StringSelect placeholder="色" onSelect={(values) => onSelect(values)}>
              <Option value="red">赤</Option>
              <Option value="blue">青</Option>
            </StringSelect>
          </ActionRow>
          <ActionRow>
            <Button onClick={() => setCount((c) => c + 1)}>+1</Button>
          </ActionRow>
        </>
      );
    });
    const { screen, user } = await renderView(View, {});

    await user.select("色", ["blue"]);
    // 別の操作で描画し直しても選択は残る
    await user.click("+1");

    expect({
      selected: selectedValues(screen.getSelect("色").options),
      text: screen.getByText(/^回数/),
      calls: onSelect.mock.calls,
    }).toStrictEqual({ selected: ["blue"], text: "回数: 1", calls: [[["blue"]]] });
  });

  test("value を渡すと、内部の state ではなく value の選択を表示する", async () => {
    const View = defineView("controlled-string", () => (
      <ActionRow>
        <StringSelect placeholder="色" value={["red"]} onSelect={() => {}}>
          <Option value="red">赤</Option>
          <Option value="blue">青</Option>
        </StringSelect>
      </ActionRow>
    ));
    const { screen, user } = await renderView(View, {});

    await user.select("色", ["blue"]);

    expect(selectedValues(screen.getSelect("色").options)).toStrictEqual(["red"]);
  });

  test("onSelect を省略しても、選択を保持する", async () => {
    const View = defineView("uncontrolled-no-handler", () => (
      <ActionRow>
        <StringSelect placeholder="色">
          <Option value="red">赤</Option>
          <Option value="blue">青</Option>
        </StringSelect>
      </ActionRow>
    ));
    const { screen, user } = await renderView(View, {});

    await user.select("色", ["red"]);

    expect(selectedValues(screen.getSelect("色").options)).toStrictEqual(["red"]);
  });
});

describe("自動で選択肢が入るセレクトメニュー", () => {
  test("UserSelect は value を省略すると、選んだユーザーを default_values に残す", async () => {
    const View = defineView("uncontrolled-user", () => (
      <ActionRow>
        <UserSelect placeholder="担当者" />
      </ActionRow>
    ));
    const { screen, user } = await renderView(View, {});

    await user.select("担当者", [OTHER_USER.id], {
      resolved: { users: { [OTHER_USER.id]: OTHER_USER } },
    });

    expect(defaultValuesOf(screen.message.components)).toStrictEqual([
      { id: OTHER_USER.id, type: "user" },
    ]);
  });

  test("MentionableSelect は、ユーザーかロールかを区別して残す", async () => {
    const role = {
      id: "200000000000000001",
      name: "管理者",
      color: 0,
      colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
      hoist: false,
      position: 1,
      permissions: "0",
      managed: false,
      mentionable: true,
      flags: 0,
    };
    const View = defineView("uncontrolled-mentionable", () => (
      <ActionRow>
        <MentionableSelect placeholder="対象" maxValues={2} />
      </ActionRow>
    ));
    const { screen, user } = await renderView(View, {});

    await user.select("対象", [OTHER_USER.id, role.id], {
      resolved: { users: { [OTHER_USER.id]: OTHER_USER }, roles: { [role.id]: role } },
    });

    expect(defaultValuesOf(screen.message.components)).toStrictEqual([
      { id: OTHER_USER.id, type: "user" },
      { id: role.id, type: "role" },
    ]);
  });
});

describe("OverflowMenu", () => {
  test("項目を押すと onClick が呼ばれ、ボタンと同じように state を更新できる", async () => {
    const View = defineView("overflow-menu", () => {
      const [action, setAction] = useState("なし");
      return (
        <>
          <TextDisplay>操作: {action}</TextDisplay>
          <ActionRow>
            <Button onClick={() => setAction("警告")}>警告</Button>
            <OverflowMenu>
              <MenuGroup label="追加の操作">
                <MenuItem onClick={() => setAction("キック")}>キック</MenuItem>
                <MenuItem style="danger" onClick={() => setAction("BAN")}>
                  BAN
                </MenuItem>
              </MenuGroup>
            </OverflowMenu>
          </ActionRow>
        </>
      );
    });

    const { screen, user } = await renderView(View, {});
    await user.click(screen.getMenuItem("BAN"));
    const afterBan = screen.texts();
    await user.click(screen.getMenuItem("キック"));

    expect({
      afterBan,
      afterKick: screen.texts(),
      group: screen.getMenuItem("BAN").group,
      debug: screen.debug(),
    }).toMatchInlineSnapshot(`
      {
        "afterBan": [
          "操作: BAN",
        ],
        "afterKick": [
          "操作: キック",
        ],
        "debug": "操作: キック
      [ActionRow]
        [Button secondary] 警告
        [OverflowMenu]
          追加の操作
            [MenuItem default] キック
            [MenuItem danger] BAN",
        "group": "追加の操作",
      }
    `);
  });
});
