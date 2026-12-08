import { renderView, TEST_USER } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { Feedback } from "./modal.tsx";

describe("Feedback", () => {
  test("modal で入力した値で state を更新する", async () => {
    const { screen, user } = await renderView(Feedback, { topic: "勉強会" });

    await user.click("感想を送る");
    const title = screen.modal?.title;
    await user.submitModal({ rating: "good", comment: undefined, anonymous: false });

    expect({ title, texts: screen.texts(), modal: screen.modal }).toStrictEqual({
      title: "勉強会 の感想",
      texts: [`${TEST_USER.username}: 勉強会 は good`],
      modal: undefined,
    });
  });

  test("reject したら理由を本人にだけ表示し、表示を変えない", async () => {
    const { screen, user } = await renderView(Feedback, { topic: "勉強会" });

    await user.click("感想を送る");
    await user.submitModal({ rating: "bad", anonymous: true });

    expect({ texts: screen.texts(), ephemerals: screen.ephemerals() }).toStrictEqual({
      texts: ["まだ感想はありません"],
      ephemerals: ["「いまひとつ」の場合はコメントを書いてください"],
    });
  });
});
