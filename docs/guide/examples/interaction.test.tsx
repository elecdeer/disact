import { defineView, Option, StringSelect, ActionRow } from "disact";
import { renderView, TEST_USER } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { AdminPanel, Assignee, ColorPicker, Poll } from "./interaction.tsx";

const OTHER_USER = { ...TEST_USER, id: "100000000000000002", username: "other" };
const GUILD_ID = "300000000000000009";

describe("Poll", () => {
  test("access: anyone なら、コマンドを実行した人以外も投票できる", async () => {
    const { screen, user } = await renderView(Poll, { question: "昼はカレー？" });

    await user.click("投票する");
    await user.click("投票する", { as: OTHER_USER });
    await user.click("投票する", { as: OTHER_USER });

    expect(screen.texts()).toStrictEqual(["昼はカレー？（2 票）"]);
  });
});

describe("AdminPanel", () => {
  test("ロールを持たないメンバーの操作は拒否する", async () => {
    // renderView のメンバーはロールを持たない
    const { screen, user } = await renderView(AdminPanel, {}, { guildId: GUILD_ID });

    await user.click("ロックする");

    expect({ texts: screen.texts(), ephemerals: screen.ephemerals() }).toStrictEqual({
      texts: ["🔓 解除中"],
      ephemerals: ["このメッセージを操作できるのは、コマンドを実行した人だけです。"],
    });
  });
});

describe("ColorPicker", () => {
  test("選んだ値を表示し、選択状態を保つ", async () => {
    const { screen, user } = await renderView(ColorPicker, {});

    await user.select("色を選ぶ", ["green"]);

    expect({
      text: screen.getByText(/^選択中/),
      selected: screen
        .getSelect("色を選ぶ")
        .options.filter((option) => option.selected)
        .map((option) => option.value),
    }).toStrictEqual({ text: "選択中: 緑", selected: ["green"] });
  });

  test("value を渡さないセレクトメニューは、更新後も直前の選択を保持する", async () => {
    const Uncontrolled = defineView("uncontrolled", () => (
      <ActionRow>
        <StringSelect placeholder="色を選ぶ" onSelect={() => {}}>
          <Option value="red">赤</Option>
          <Option value="blue">青</Option>
        </StringSelect>
      </ActionRow>
    ));
    const { screen, user } = await renderView(Uncontrolled, {});

    await user.select("色を選ぶ", ["blue"]);

    expect(
      screen
        .getSelect()
        .options.filter((option) => option.selected)
        .map((option) => option.value),
    ).toStrictEqual(["blue"]);
  });
});

describe("Assignee", () => {
  test("選んだユーザーの解決済みの情報を受け取る", async () => {
    const { screen, user } = await renderView(Assignee, {});

    await user.select("担当者を選ぶ", [OTHER_USER.id], {
      resolved: { users: { [OTHER_USER.id]: { ...OTHER_USER, global_name: "ほか" } } },
    });

    expect(screen.texts()).toStrictEqual(["担当: ほか（言語: ja）"]);
  });
});
