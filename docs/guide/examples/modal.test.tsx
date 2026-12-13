import { ActionRow, Button, defineView, TextDisplay, useModal, useState } from "disact";
import { renderCommand, renderView, TEST_USER } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { Feedback, FeedbackReceipt, feedbackCommand, VacationModal } from "./modal.tsx";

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

describe("feedbackCommand", () => {
  test("コマンドで modal を開き、submit された値で返信する", async () => {
    const { screen, user } = await renderCommand("feedback", {
      views: [FeedbackReceipt],
      commands: { feedback: feedbackCommand },
    });

    const title = screen.modal?.title;
    await user.submitModal({ rating: "good", anonymous: true });

    expect({ title, texts: screen.texts() }).toStrictEqual({
      title: "全般 の感想",
      texts: ["匿名: 全般 は good"],
    });
  });
});

describe("VacationModal", () => {
  const Vacation = defineView("vacation-view", () => {
    const [result, setResult] = useState("未申請");
    const vacation = useModal(VacationModal, {
      onSubmit: (values) => setResult(`${values.start}〜${values.end ?? "未定"}`),
    });
    return (
      <>
        <TextDisplay>{result}</TextDisplay>
        <ActionRow>
          <Button onClick={() => vacation.open({})}>申請する</Button>
        </ActionRow>
      </>
    );
  });

  test("部品で置いた入力欄も、modal の値のキーで受け取る", async () => {
    const { screen, user } = await renderView(Vacation, {});

    await user.click("申請する");
    const fields = screen.modal?.components.map((c) =>
      c.type === 18 ? [c.label, c.component.custom_id] : c,
    );
    await user.submitModal({ start: "2026-12-24", end: undefined, reason: undefined });

    expect({ fields, texts: screen.texts() }).toStrictEqual({
      fields: [
        ["開始日", "start"],
        ["終了日", "end"],
        ["コメント", "reason"],
      ],
      texts: ["2026-12-24〜未定"],
    });
  });
});
