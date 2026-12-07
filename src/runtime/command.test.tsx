import type { APIModalInteractionResponseCallbackData } from "discord-api-types/v10";
import { describe, expect, test, vi } from "vite-plus/test";
import { createGatewayHandler } from "../gateway/handler.ts";
import { defineModal, Modal, TextDisplay, useInteraction } from "../index.ts";
import {
  createCommandInteraction,
  createMockRest,
  createModalSubmitInteraction,
} from "../testing/index.ts";
import { createDisact } from "./app.ts";
import { defineCommand } from "./command.ts";
import { encodeCommandModalCustomId } from "./custom-id.ts";
import type { InteractionResponse, MessageData } from "./message-body.ts";
import type { InteractionRouterOptions } from "./router.ts";
import { defineView } from "./view.ts";

const Feedback = defineModal<{ topic: string }, { body: string }>(
  "feedback",
  (props, { TextInput }) => (
    <Modal title={`${props.topic} への感想`}>
      <TextInput name="body" label="本文" />
    </Modal>
  ),
);

const Thanks = defineView("thanks", (props: { topic: string; body: string }) => {
  const { user } = useInteraction();
  return (
    <TextDisplay>
      {user?.username ?? "?"}: {props.topic} / {props.body}
    </TextDisplay>
  );
});

/**
 * コマンドを Gateway の handler で処理し、callback に送られた応答を集める。
 */
const setup = (commands: InteractionRouterOptions["commands"], deferAfterMs?: number) => {
  const rest = createMockRest();
  const responses: InteractionResponse[] = [];
  const edits: MessageData[] = [];
  const onError = vi.fn();
  const app = createDisact({ views: [Thanks], rest: { fetch: rest.fetch }, deferAfterMs });
  const gateway = createGatewayHandler(app, { commands, onError });
  let count = 0;

  /**
   * interaction token を作り、callback の応答を集めるよう登録する。
   */
  const token = (): string => {
    count += 1;
    const created = `token-${count}`;
    rest.register(created, {
      editOriginal: (data) => edits.push(data),
      followup: () => {},
      getOriginal: () => ({}),
      callback: (response) => responses.push(response),
    });
    return created;
  };
  return { gateway, responses, edits, onError, token };
};

/**
 * 応答から modal を取り出す。modal でなければ例外にする。
 */
const modalOf = (
  response: InteractionResponse | undefined,
): APIModalInteractionResponseCallbackData => {
  if (response?.type !== 9)
    throw new Error(`modal の応答ではありません: ${JSON.stringify(response)}`);
  return response.data;
};

describe("defineCommand", () => {
  const feedback = defineCommand({
    modal: Feedback,
    handle: (_, { openModal, options }) => openModal({ topic: options.string("topic") ?? "全般" }),
    onSubmit: (values, props, { reply, reject }) => {
      if (values.body === "NG") return reject("その内容は送れません");
      return reply(Thanks, { topic: props.topic, body: values.body });
    },
  });

  test("コマンドへの応答で modal を開く", async () => {
    const { gateway, responses, token } = setup({ feedback });

    await gateway.handle(
      createCommandInteraction({
        name: "feedback",
        token: token(),
        options: [{ name: "topic", type: 3, value: "新機能" }],
      }),
    );

    const modal = modalOf(responses[0]);
    expect({ title: modal.title, customId: modal.custom_id }).toStrictEqual({
      title: "新機能 への感想",
      customId: encodeCommandModalCustomId("feedback", { topic: "新機能" }),
    });
  });

  test("submit された値と開いたときの props を onSubmit で受け取り、view で返信する", async () => {
    const { gateway, responses, token } = setup({ feedback });
    await gateway.handle(createCommandInteraction({ name: "feedback", token: token() }));

    await gateway.handle(
      createModalSubmitInteraction({
        modal: modalOf(responses[0]),
        values: { body: "便利です" },
        token: token(),
      }),
    );

    expect(JSON.stringify(responses[1])).toContain("tester: 全般 / 便利です");
  });

  test("reject の理由は本人にだけ返す", async () => {
    const { gateway, responses, token } = setup({ feedback });
    await gateway.handle(createCommandInteraction({ name: "feedback", token: token() }));

    await gateway.handle(
      createModalSubmitInteraction({
        modal: modalOf(responses[0]),
        values: { body: "NG" },
        token: token(),
      }),
    );

    expect(responses[1]).toStrictEqual({
      type: 4,
      data: { content: "その内容は送れません", flags: 64, allowed_mentions: { parse: [] } },
    });
  });

  test("modal を開かない定義に変わったコマンドの submit は、期限切れとして返す", async () => {
    const { gateway, responses, token } = setup({
      feedback: (_, { reply }) => reply(Thanks, { topic: "x", body: "y" }),
    });

    await gateway.handle(
      createModalSubmitInteraction({
        modal: {
          custom_id: encodeCommandModalCustomId("feedback", { topic: "全般" }) ?? "",
          title: "感想",
          components: [],
        },
        values: {},
        token: token(),
      }),
    );

    expect(responses[0]?.type === 4 ? responses[0].data?.content : undefined).toBe(
      "このメッセージの操作は期限切れです。もう一度コマンドを実行してください。",
    );
  });

  test("props が custom_id に収まらなければ、エラーとして onError に渡す", async () => {
    const { gateway, onError, token } = setup({
      feedback: defineCommand({
        modal: Feedback,
        handle: (_, { openModal }) => openModal({ topic: "あ".repeat(200) }),
        onSubmit: (_, __, { reject }) => reject("unused"),
      }),
    });

    const result = await gateway.handle(
      createCommandInteraction({ name: "feedback", token: token() }),
    );

    expect({ result, message: String(onError.mock.calls[0]?.[0]) }).toStrictEqual({
      result: "failed",
      message: expect.stringContaining("custom_id に収まりません"),
    });
  });

  test("submit の処理が遅ければ先に defer し、reject の理由は元のメッセージの編集で送る", async () => {
    const gate = Promise.withResolvers<void>();
    const { gateway, responses, edits, token } = setup(
      {
        feedback: defineCommand({
          modal: Feedback,
          ephemeral: true,
          handle: (_, { openModal }) => openModal({ topic: "全般" }),
          onSubmit: async (_, __, { reject }) => {
            await gate.promise;
            return reject("締め切りを過ぎました");
          },
        }),
      },
      10,
    );
    await gateway.handle(createCommandInteraction({ name: "feedback", token: token() }));

    await gateway.handle(
      createModalSubmitInteraction({
        modal: modalOf(responses[0]),
        values: { body: "x" },
        token: token(),
      }),
    );
    gate.resolve();
    await gateway.drain();

    expect({ deferred: responses[1], edits }).toStrictEqual({
      deferred: { type: 5, data: { flags: 64 } },
      edits: [{ content: "締め切りを過ぎました", allowed_mentions: { parse: [] } }],
    });
  });
});
