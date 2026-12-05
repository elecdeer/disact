import { describe, expect, test, vi } from "vite-plus/test";
import type { SerializedMessage } from "../core/components/message.ts";
import type { DisactNode } from "../core/element.ts";
import { createRenderer } from "../core/renderer.ts";
import { serializeMessage } from "../core/serialize.ts";
import { ActionRow, Button, Suspense, TextDisplay } from "../index.ts";
import { createStreamer, type StreamerOptions } from "./stream.ts";

/**
 * メッセージ JSON 内の TextDisplay の内容を取り出す。
 */
const textsOf = (data: unknown): string[] =>
  [...JSON.stringify(data).matchAll(/"type":10,"content":"([^"]*)"/g)].map((m) => m[1] ?? "");

/**
 * 中身の描画が gate の解決まで終わらない view を描画し、Streamer を作る。
 * custom_id には、保存のたびに増える番号（payload）を入れる。
 */
const setup = async (
  options: {
    readonly withButton?: boolean;
    readonly overrides?: Partial<StreamerOptions<number>>;
  } = {},
) => {
  const gate = Promise.withResolvers<void>();
  const Slow = async (): Promise<DisactNode> => {
    await gate.promise;
    return <TextDisplay>中身</TextDisplay>;
  };
  const renderer = createRenderer();
  const tree = await renderer.render(
    <>
      <Suspense fallback={<TextDisplay>読み込み中</TextDisplay>}>
        <Slow />
      </Suspense>
      {options.withButton === true && (
        <ActionRow>
          <Button>更新</Button>
        </ActionRow>
      )}
    </>,
    { deadline: Date.now() },
  );
  let revision = 0;
  const delivered: string[][] = [];
  const onError = vi.fn();
  const streamer = createStreamer<number>({
    renderer,
    onError,
    persist: async () => {
      revision += 1;
      return revision;
    },
    serialize: (rendered, payload) =>
      serializeMessage(rendered, { customId: () => `id-${payload}` }),
    deliver: async (message) => {
      delivered.push(textsOf(message));
    },
    known: [],
    ...options.overrides,
  });
  return { streamer, tree, gate, delivered, onError };
};

describe("createStreamer", () => {
  test("present したときに間に合わなかった中身ができたら、deliver で差し替える", async () => {
    const { streamer, tree, gate, delivered } = await setup();

    const initial = streamer.present(tree, 0);
    gate.resolve();
    await streamer.stream();

    expect({ initial: textsOf(initial), delivered }).toStrictEqual({
      initial: ["読み込み中"],
      delivered: [["中身"]],
    });
  });

  test("present の時点で中身ができていれば、それを送り、差し替えはしない", async () => {
    const { streamer, tree, gate, delivered } = await setup();
    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const initial = streamer.present(tree, 0);
    await streamer.stream();

    expect({ initial: textsOf(initial), delivered }).toStrictEqual({
      initial: ["中身"],
      delivered: [],
    });
  });

  test("persist が競合したら差し替えをやめる", async () => {
    const { streamer, tree, gate, delivered } = await setup({
      overrides: { persist: async () => undefined },
    });

    streamer.present(tree, 0);
    gate.resolve();
    await streamer.stream();

    expect(delivered).toStrictEqual([]);
  });

  test.each([
    { case: "送ったメッセージのまま", current: "id-0", delivered: [["中身"]] },
    {
      case: "送る前から表示されていたもの（応答の反映前）",
      current: "id-before",
      delivered: [["中身"]],
    },
    { case: "別の操作で変わっていた", current: "id-other", delivered: [] },
  ])("今のメッセージが$caseなら、それに応じて差し替える", async ({ current, delivered }) => {
    const fetchCurrent = vi.fn(async () => ({
      components: [{ type: 1, components: [{ type: 2, custom_id: current }] }],
    }));
    const setupResult = await setup({
      withButton: true,
      overrides: {
        fetchCurrent,
        known: [[{ type: 1, components: [{ type: 2, custom_id: "id-before" }] }]],
      },
    });

    setupResult.streamer.present(setupResult.tree, 0);
    setupResult.gate.resolve();
    await setupResult.streamer.stream();

    expect({
      delivered: setupResult.delivered,
      fetched: fetchCurrent.mock.calls.length,
    }).toStrictEqual({ delivered, fetched: 1 });
  });

  test("操作できる部品が無ければ、今のメッセージを取得せずに差し替える", async () => {
    const fetchCurrent = vi.fn(async () => ({ components: [] }));
    const { streamer, tree, gate, delivered } = await setup({ overrides: { fetchCurrent } });

    streamer.present(tree, 0);
    gate.resolve();
    await streamer.stream();

    expect({ delivered, fetched: fetchCurrent.mock.calls.length }).toStrictEqual({
      delivered: [["中身"]],
      fetched: 0,
    });
  });

  test("差し替えの送信が失敗しても reject せず、onError に渡す", async () => {
    const { streamer, tree, gate, onError } = await setup({
      overrides: {
        deliver: async (_message: SerializedMessage) => {
          throw new Error("送信に失敗しました");
        },
      },
    });

    streamer.present(tree, 0);
    gate.resolve();
    await streamer.stream();

    expect(onError.mock.calls.map(([error]) => String(error))).toStrictEqual([
      "Error: 送信に失敗しました",
    ]);
  });
});
