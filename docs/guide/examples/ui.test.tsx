import { renderView } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { DeleteItem, MemberPicker, TagPicker } from "./ui.tsx";

describe("DeleteItem", () => {
  test("確認のボタンを押すと onConfirm を実行する", async () => {
    const { screen, user } = await renderView(DeleteItem, {});

    await user.click("削除");
    const buttons = [
      screen.queryButton("削除する")?.label,
      screen.queryButton("キャンセル")?.label,
    ];
    await user.click("削除する");

    expect({ buttons, text: screen.texts() }).toStrictEqual({
      buttons: ["削除する", "キャンセル"],
      text: ["削除しました"],
    });
  });
});

describe("TagPicker", () => {
  test("ほかのページの選択を残したまま選べる", async () => {
    const { screen, user } = await renderView(TagPicker, {});

    await user.select(/^タグ/, ["tag-1", "tag-2"]);
    await user.click("▶");
    await user.select(/^タグ/, ["tag-30"]);

    expect({
      text: screen.getByText(/^選択中/),
      placeholder: screen.getSelect().placeholder,
    }).toStrictEqual({
      text: "選択中: tag-1, tag-2, tag-30",
      placeholder: "タグ（2/2・3 件選択中）",
    });
  });
});

describe("MemberPicker", () => {
  test("次のページを取得して選べる", async () => {
    const { screen, user } = await renderView(MemberPicker, {});

    await user.click("▶");
    await user.select(/^メンバー/, ["12"]);

    expect({
      text: screen.getByText(/^選択中/),
      placeholder: screen.getSelect().placeholder,
    }).toStrictEqual({ text: "選択中の ID: 12", placeholder: "メンバー（2）" });
  });
});
