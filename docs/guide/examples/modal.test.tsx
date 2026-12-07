import { createDisact, createGatewayHandler, type InteractionResponse } from "disact";
import {
  createCommandInteraction,
  createMockRest,
  createModalSubmitInteraction,
  renderView,
  TEST_USER,
} from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { Feedback, FeedbackReceipt, feedbackCommand } from "./modal.tsx";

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
    const rest = createMockRest();
    const responses: InteractionResponse[] = [];
    for (const token of ["command", "submit"]) {
      rest.register(token, {
        editOriginal: () => {},
        followup: () => {},
        getOriginal: () => ({}),
        callback: (response) => responses.push(response),
      });
    }
    const app = createDisact({ views: [FeedbackReceipt], rest: { fetch: rest.fetch } });
    const gateway = createGatewayHandler(app, { commands: { feedback: feedbackCommand } });

    await gateway.handle(createCommandInteraction({ name: "feedback", token: "command" }));
    const opened = responses[0];
    if (opened?.type !== 9) throw new Error("modal が開いていません");
    await gateway.handle(
      createModalSubmitInteraction({
        modal: opened.data,
        values: { rating: "good", anonymous: true },
        token: "submit",
      }),
    );

    expect({ title: opened.data.title, reply: JSON.stringify(responses[1]) }).toStrictEqual({
      title: "全般 の感想",
      reply: expect.stringContaining("匿名: 全般 は good"),
    });
  });
});
