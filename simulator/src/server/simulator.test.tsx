/** @jsxImportSource disact */
import { generateKeyPairSync } from "node:crypto";
import {
  ActionRow,
  Button,
  type CommandContext,
  File,
  Message,
  createBackgroundTasks,
  createDisact,
  createInteractionHandler,
  defineModal,
  defineView,
  type DisactNode,
  Modal,
  Suspense,
  TextDisplay,
  useModal,
  useState,
  type ViewDefinition,
} from "disact";
import { describe, expect, test } from "vite-plus/test";
import type { SimMessage } from "../shared/types.ts";
import { parseRequestBody } from "./api-body.ts";
import { createSimulator, type Simulator } from "./simulator.ts";

const TESTER = "100000000000000001";
const OTHER = "100000000000000002";
const CHANNEL = "600000000000000001";

/**
 * fetch に渡された URL を文字列にする。
 */
const urlOf = (input: string | URL | Request): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/**
 * 実物の disact の Bot とシミュレータを、ネットワークを通さずにつなぐ。
 * commands はコマンド名と、返信する view の対応。
 */
const setup = (commands: Readonly<Record<string, ViewDefinition<object>>>) => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicKeyHex = Buffer.from(
    publicKey.export({ format: "jwk" }).x ?? "",
    "base64url",
  ).toString("hex");
  const tasks = createBackgroundTasks();
  const holder: { simulator?: Simulator } = {};

  // Bot からの Discord API の呼び出しを、シミュレータの handleDiscordApi に渡す
  const apiFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const { json, files } = await parseRequestBody(new Request(urlOf(input), init));
    const result = await holder.simulator?.handleDiscordApi(
      init?.method ?? "GET",
      new URL(urlOf(input)).pathname.replace(/^\/api\/v10/, ""),
      json,
      files,
    );
    if (result === undefined) return new Response("Not Found", { status: 404 });
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
    });
  };
  const rest = { baseUrl: "http://simulator/api/v10", fetch: apiFetch, sleep: async () => {} };
  const app = createDisact({ views: Object.values(commands), rest });
  const handler = createInteractionHandler(app, {
    publicKey: publicKeyHex,
    rest,
    commands: Object.fromEntries(
      Object.entries(commands).map(([name, view]) => [
        name,
        (_: unknown, context: CommandContext) => context.reply(view, {}),
      ]),
    ),
  });
  const simulator = createSimulator({
    botUrl: "http://bot/interactions",
    privateKey,
    publicKeyHex,
    fetch: async (input, init) =>
      handler(new Request(urlOf(input), init), { waitUntil: tasks.waitUntil }),
  });
  holder.simulator = simulator;
  // 遅延が 0 なので、呼んだ時点で登録される
  void simulator.handleDiscordApi(
    "PUT",
    "/applications/900000000000000001/commands",
    Object.keys(commands).map((name) => ({ name, description: name })),
  );
  return { simulator, tasks };
};

/**
 * メッセージ内の TextDisplay の本文を取り出す。
 */
const textsOf = (message: SimMessage | undefined): string[] =>
  [...JSON.stringify(message?.components ?? []).matchAll(/"type":10,"content":"([^"]*)"/g)].map(
    (match) => match[1] ?? "",
  );

/**
 * メッセージから、ラベルが一致するボタンの custom_id を取り出す。
 */
const buttonOf = (message: SimMessage | undefined, label: string): string =>
  new RegExp(`"label":"${label}"[^}]*"custom_id":"([^"]+)"`).exec(
    JSON.stringify(message?.components),
  )?.[1] ?? "";

const Counter = defineView("counter", () => {
  const [count, setCount] = useState(0);
  return (
    <>
      <TextDisplay>回数: {count}</TextDisplay>
      <ActionRow>
        <Button onClick={() => setCount((c) => c + 1)}>+1</Button>
      </ActionRow>
    </>
  );
});

describe("シミュレータと disact の Bot", () => {
  test("コマンドを実行するとメッセージが届き、ボタンでメッセージが更新される", async () => {
    const { simulator } = setup({ counter: Counter });

    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "counter",
    });
    const [created] = simulator.getState().messages;
    await simulator.handleAction({
      kind: "component",
      userId: TESTER,
      messageId: created?.id ?? "",
      customId: buttonOf(created, "\\+1"),
      componentType: 2,
    });
    const [updated] = simulator.getState().messages;

    expect({
      created: textsOf(created),
      interaction: created?.interaction,
      updated: textsOf(updated),
      count: simulator.getState().messages.length,
    }).toStrictEqual({
      created: ["回数: 0"],
      interaction: { userId: TESTER, commandName: "counter" },
      updated: ["回数: 1"],
      count: 1,
    });
  });

  test("添付ファイルのあるメッセージは、添付を記録して attachment:// を配信する URL に置き換える", async () => {
    const Report = defineView("report", () => {
      const [version, setVersion] = useState(1);
      return (
        <Message files={[{ name: "report.txt", data: `v${version}`, description: "集計" }]}>
          <File url="attachment://report.txt" />
          <ActionRow>
            <Button onClick={() => setVersion((v) => v + 1)}>更新</Button>
          </ActionRow>
        </Message>
      );
    });
    const { simulator } = setup({ report: Report });

    /**
     * メッセージの添付ファイルと、File の URL と、配信する中身を読む。
     */
    const read = (message: SimMessage | undefined) => {
      const [attachment] = message?.attachments ?? [];
      const stored = simulator.getAttachment(attachment?.id ?? "");
      return {
        attachment: [attachment?.filename, attachment?.description, attachment?.contentType],
        url: attachment?.url === `/attachments/${attachment?.id}/report.txt`,
        fileUrl: JSON.stringify(message?.components).includes(`"url":"${attachment?.url}"`),
        content: new TextDecoder().decode(stored?.data),
      };
    };

    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "report",
    });
    const [created] = simulator.getState().messages;
    await simulator.handleAction({
      kind: "component",
      userId: TESTER,
      messageId: created?.id ?? "",
      customId: buttonOf(created, "更新"),
      componentType: 2,
    });
    const [updated] = simulator.getState().messages;

    const expected = {
      attachment: ["report.txt", "集計", "text/plain; charset=utf-8"],
      url: true,
      fileUrl: true,
    };
    expect({ created: read(created), updated: read(updated) }).toStrictEqual({
      created: { ...expected, content: "v1" },
      updated: { ...expected, content: "v2" },
    });
  });

  test("reuse を指定した添付は、更新しても同じ添付を残す", async () => {
    const Board = defineView("board", () => {
      const [round, setRound] = useState(1);
      return (
        <Message
          files={[
            { name: "logo.png", data: "logo", reuse: true },
            { name: "score.txt", data: `round ${round}` },
          ]}
        >
          <File url="attachment://logo.png" />
          <File url="attachment://score.txt" />
          <ActionRow>
            <Button onClick={() => setRound((r) => r + 1)}>次へ</Button>
          </ActionRow>
        </Message>
      );
    });
    const { simulator } = setup({ board: Board });
    /**
     * 添付のファイル名と id の対応を読む。
     */
    const idsOf = (message: SimMessage | undefined) =>
      Object.fromEntries((message?.attachments ?? []).map((item) => [item.filename, item.id]));

    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "board",
    });
    const [created] = simulator.getState().messages;
    await simulator.handleAction({
      kind: "component",
      userId: TESTER,
      messageId: created?.id ?? "",
      customId: buttonOf(created, "次へ"),
      componentType: 2,
    });
    const [updated] = simulator.getState().messages;
    const before = idsOf(created);
    const after = idsOf(updated);

    expect({
      logo: after["logo.png"] === before["logo.png"],
      score: after["score.txt"] !== before["score.txt"],
      names: Object.keys(after).sort(),
    }).toStrictEqual({ logo: true, score: true, names: ["logo.png", "score.txt"] });
  });

  test("Components V2 のメッセージでは、部品から参照していない添付を保存しない", async () => {
    const Loose = defineView("loose", () => (
      <Message
        files={[
          { name: "shown.txt", data: "shown" },
          { name: "loose.txt", data: "loose" },
        ]}
      >
        <File url="attachment://shown.txt" />
      </Message>
    ));
    const { simulator } = setup({ loose: Loose });

    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "loose",
    });
    const [created] = simulator.getState().messages;

    expect(created?.attachments.map((attachment) => attachment.filename)).toStrictEqual([
      "shown.txt",
    ]);
  });

  test("ほかのユーザーが押すと、そのユーザーにだけ見えるエラーが届く", async () => {
    const { simulator } = setup({ counter: Counter });
    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "counter",
    });
    const [created] = simulator.getState().messages;

    await simulator.handleAction({
      kind: "component",
      userId: OTHER,
      messageId: created?.id ?? "",
      customId: buttonOf(created, "\\+1"),
      componentType: 2,
    });
    const [, error] = simulator.getState().messages;

    expect({ content: error?.content, ephemeralTo: error?.ephemeralTo }).toStrictEqual({
      content: "このメッセージを操作できるのは、コマンドを実行した人だけです。",
      ephemeralTo: OTHER,
    });
  });

  test("modal を開いて送信すると、元のメッセージが更新される", async () => {
    const Rename = defineModal<Record<string, never>, { name: string }>(
      "rename",
      (_, { TextInput }) => (
        <Modal title="名前を変更">
          <TextInput name="name" label="新しい名前" />
        </Modal>
      ),
    );
    const Item = defineView("item", () => {
      const [name, setName] = useState("りんご");
      const rename = useModal(Rename, { onSubmit: (values) => setName(values.name) });
      return (
        <>
          <TextDisplay>{name}</TextDisplay>
          <ActionRow>
            <Button onClick={() => rename.open({})}>編集</Button>
          </ActionRow>
        </>
      );
    });
    const { simulator } = setup({ item: Item });
    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "item",
    });
    const [created] = simulator.getState().messages;

    await simulator.handleAction({
      kind: "component",
      userId: TESTER,
      messageId: created?.id ?? "",
      customId: buttonOf(created, "編集"),
      componentType: 2,
    });
    const modal = simulator.getState().modals[TESTER];
    await simulator.handleAction({
      kind: "modal-submit",
      userId: TESTER,
      values: { name: "みかん" },
    });

    expect({
      title: modal?.title,
      texts: textsOf(simulator.getState().messages[0]),
      modals: simulator.getState().modals,
    }).toStrictEqual({ title: "名前を変更", texts: ["みかん"], modals: {} });
  });

  test("Suspense の差し替えは webhook での編集でメッセージに反映される", async () => {
    const gate = Promise.withResolvers<void>();
    const Slow = async (): Promise<DisactNode> => {
      await gate.promise;
      return <TextDisplay>結果</TextDisplay>;
    };
    const Report = defineView("report", () => (
      <Suspense timeout={0} fallback={<TextDisplay>集計中</TextDisplay>}>
        <Slow />
      </Suspense>
    ));
    const { simulator, tasks } = setup({ report: Report });

    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "report",
    });
    const before = textsOf(simulator.getState().messages[0]);
    gate.resolve();
    await tasks.drain();

    expect({ before, after: textsOf(simulator.getState().messages[0]) }).toStrictEqual({
      before: ["集計中"],
      after: ["結果"],
    });
  });

  test("ボタンのある view の差し替えでは、元のメッセージを取得して変わっていないか確かめる", async () => {
    const gate = Promise.withResolvers<void>();
    const Slow = async (): Promise<DisactNode> => {
      await gate.promise;
      return <TextDisplay>結果</TextDisplay>;
    };
    const Report = defineView("report", () => {
      const [count, setCount] = useState(0);
      return (
        <>
          <Suspense timeout={0} fallback={<TextDisplay>集計中</TextDisplay>}>
            <Slow />
          </Suspense>
          <ActionRow>
            <Button onClick={() => setCount((c) => c + 1)}>{`更新 ${count}`}</Button>
          </ActionRow>
        </>
      );
    });
    const { simulator, tasks } = setup({ report: Report });

    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "report",
    });
    gate.resolve();
    await tasks.drain();

    expect({
      after: textsOf(simulator.getState().messages[0]),
      fetched: simulator.getState().logs.some((log) => log.summary === "元のメッセージを取得"),
    }).toStrictEqual({ after: ["結果"], fetched: true });
  });

  test("Bot とのやり取りを記録する", async () => {
    const { simulator } = setup({ counter: Counter });

    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "counter",
    });

    expect(simulator.getState().logs.map((log) => `${log.direction} ${log.summary}`)).toStrictEqual(
      ["← コマンドを登録しました（1 件）", "→ /counter", "← 応答 200"],
    );
  });
});

describe("Bot が応答しなかったとき", () => {
  /**
   * 応答を順に返す偽の Bot につないだシミュレータを作る。
   */
  const setupFailing = (
    responses: readonly ((signal: AbortSignal | undefined) => Promise<Response>)[],
    options: { responseTimeoutMs?: number } = {},
  ) => {
    const { privateKey } = generateKeyPairSync("ed25519");
    let count = 0;
    const simulator = createSimulator({
      botUrl: "http://bot/interactions",
      privateKey,
      publicKeyHex: "",
      ...options,
      fetch: async (_, init) => {
        const respond = responses[count] ?? responses[responses.length - 1];
        count += 1;
        if (respond === undefined) throw new Error("応答がありません");
        return respond(init?.signal ?? undefined);
      },
    });
    // 遅延が 0 なので、呼んだ時点で登録される
    void simulator.handleDiscordApi("PUT", "/applications/1/commands", [
      { name: "ping", description: "ping" },
    ]);
    return simulator;
  };
  const reply = async () => Response.json({ type: 4, data: { content: "pong", components: [] } });
  const rejected = async () => new Response("Invalid signature", { status: 401 });
  const runCommand = (simulator: Simulator) =>
    simulator.handleAction({ kind: "command", userId: TESTER, channelId: CHANNEL, name: "ping" });
  const clickFirst = (simulator: Simulator, userId: string) =>
    simulator.handleAction({
      kind: "component",
      userId,
      messageId: simulator.getState().messages[0]?.id ?? "",
      customId: "button",
      componentType: 2,
    });

  test("コマンドで応答がエラーなら、実行した本人にだけ見える失敗のメッセージを出す", async () => {
    const simulator = setupFailing([rejected]);

    await runCommand(simulator);

    expect(
      simulator.getState().messages.map((message) => ({
        status: message.status,
        ephemeralTo: message.ephemeralTo,
        failures: message.failures,
        interaction: message.interaction,
      })),
    ).toStrictEqual([
      {
        status: "failed",
        ephemeralTo: TESTER,
        failures: { [TESTER]: "Bot が 401 を返しました: Invalid signature" },
        interaction: { userId: TESTER, commandName: "ping" },
      },
    ]);
  });

  test("部品の操作で失敗したら、操作した人の分だけメッセージに記録し、次に成功したら消す", async () => {
    const simulator = setupFailing([reply, rejected, rejected, reply]);
    await runCommand(simulator);

    await clickFirst(simulator, TESTER);
    await clickFirst(simulator, OTHER);
    const failed = simulator.getState().messages[0]?.failures;
    await clickFirst(simulator, TESTER);

    expect({
      failed: Object.keys(failed ?? {}),
      after: Object.keys(simulator.getState().messages[0]?.failures ?? {}),
      count: simulator.getState().messages.length,
    }).toStrictEqual({ failed: [TESTER, OTHER], after: [OTHER], count: 2 });
  });

  test("決められた時間内に応答が無ければ失敗にする", async () => {
    const simulator = setupFailing(
      [
        // 応答を返さず、fetch に渡された signal で中断されるまで待つ
        (signal) =>
          new Promise<Response>((_, reject) =>
            signal?.addEventListener("abort", () => reject(signal.reason)),
          ),
      ],
      { responseTimeoutMs: 10 },
    );

    await runCommand(simulator);

    expect(simulator.getState().messages[0]?.failures).toStrictEqual({
      [TESTER]: "Bot が 0.01 秒以内に応答しませんでした",
    });
  });
});

describe("ログのクリア", () => {
  test("ログだけを消し、メッセージは残す", async () => {
    const { simulator } = setup({ counter: Counter });
    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "counter",
    });

    await simulator.handleAction({ kind: "clear-logs" });

    expect({
      logs: simulator.getState().logs,
      messages: simulator.getState().messages.length,
    }).toStrictEqual({ logs: [], messages: 1 });
  });
});

describe("ログと関係する記録", () => {
  test("1 回の操作のログと、応答で作られ編集されたメッセージを interaction ごとにまとめる", async () => {
    const gate = Promise.withResolvers<void>();
    const Slow = async (): Promise<DisactNode> => {
      await gate.promise;
      return <TextDisplay>結果</TextDisplay>;
    };
    const Report = defineView("report", () => (
      <Suspense timeout={0} fallback={<TextDisplay>集計中</TextDisplay>}>
        <Slow />
      </Suspense>
    ));
    const { simulator, tasks } = setup({ report: Report });

    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "report",
    });
    const editedBefore = simulator.getState().messages[0]?.editedAt;
    gate.resolve();
    await tasks.drain();
    const state = simulator.getState();
    const [interaction] = Object.values(state.interactions);

    expect({
      interaction: { label: interaction?.label, messageIds: interaction?.messageIds },
      logs: state.logs
        .filter((entry) => entry.interactionId === interaction?.id)
        .map((entry) => [entry.summary, entry.status, entry.error]),
      editedBefore,
      edited: typeof state.messages[0]?.editedAt,
    }).toStrictEqual({
      interaction: { label: "/report", messageIds: [state.messages[0]?.id] },
      logs: [
        ["/report", undefined, false],
        ["応答 200", 200, false],
        ["元のメッセージを編集", 200, false],
      ],
      editedBefore: undefined,
      edited: "number",
    });
  });

  test("部品の操作は、ボタンのラベルで記録する", async () => {
    const { simulator } = setup({ counter: Counter });
    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "counter",
    });
    const [created] = simulator.getState().messages;

    await simulator.handleAction({
      kind: "component",
      userId: TESTER,
      messageId: created?.id ?? "",
      customId: buttonOf(created, "\\+1"),
      componentType: 2,
    });

    expect(
      Object.values(simulator.getState().interactions).map((interaction) => interaction.label),
    ).toStrictEqual(["/counter", "ボタン「+1」"]);
  });

  test("defer した応答を最初に埋めるのは、編集として扱わない", async () => {
    const gate = Promise.withResolvers<void>();
    const Slow = async (): Promise<DisactNode> => {
      await gate.promise;
      return <TextDisplay>結果</TextDisplay>;
    };
    const Deferred = defineView("deferred", () => <Slow />);
    const { simulator, tasks } = setup({ deferred: Deferred });

    const running = simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "deferred",
    });
    await running;
    const status = simulator.getState().messages[0]?.status;
    gate.resolve();
    await tasks.drain();

    expect({ status, editedAt: simulator.getState().messages[0]?.editedAt }).toStrictEqual({
      status: "thinking",
      editedAt: undefined,
    });
  });

  test("対応していない API の呼び出しも、失敗としてログに残す", async () => {
    const { simulator } = setup({});

    const response = await simulator.handleDiscordApi("GET", "/channels/1/messages", undefined);
    const last = simulator.getState().logs.at(-1);

    expect({
      response,
      log: [last?.summary, last?.status, last?.error],
    }).toStrictEqual({
      response: undefined,
      log: ["未対応の API: GET /channels/1/messages", 404, true],
    });
  });
});

describe("コマンドの保存", () => {
  test("保存してあったコマンドで始め、登録し直したら通知する。新しい ID は保存してあった ID と重ならない", async () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const saved: (readonly string[])[] = [];
    const simulator = createSimulator({
      botUrl: "http://bot/interactions",
      privateKey,
      publicKeyHex: "",
      initialCommands: [{ id: "1000000000000000050", name: "old", description: "" }],
      onCommandsChange: (commands) => saved.push(commands.map((command) => command.name)),
    });
    const initial = simulator.getState().commands.map((command) => command.name);

    await simulator.handleDiscordApi("PUT", "/applications/1/commands", [
      { name: "new", description: "" },
    ]);
    const [registered] = simulator.getState().commands;

    expect({
      initial,
      saved,
      newer: BigInt(registered?.id ?? "0") > 1_000_000_000_000_000_050n,
    }).toStrictEqual({ initial: ["old"], saved: [["new"]], newer: true });
  });
});

describe("遅延", () => {
  /**
   * 待った時間を記録する、Bot につながっていないシミュレータを作る。
   */
  const setupDelayed = () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const slept: number[] = [];
    const saved: unknown[] = [];
    const simulator = createSimulator({
      botUrl: "http://bot/interactions",
      privateKey,
      publicKeyHex: "",
      fetch: async () => Response.json({ type: 4, data: { content: "pong" } }),
      sleep: async (ms) => {
        slept.push(ms);
      },
      random: () => 0.5,
      onLatencyChange: (latency) => saved.push(latency),
    });
    return { simulator, slept, saved };
  };
  const LATENCY = { interaction: { min: 100, max: 200 }, api: { min: 0, max: 1000 } };

  test("設定を変えると状態に反映し、保存のために通知する", async () => {
    const { simulator, saved } = setupDelayed();

    await simulator.handleAction({ kind: "set-latency", latency: LATENCY });

    expect({ state: simulator.getState().latency, saved }).toStrictEqual({
      state: LATENCY,
      saved: [LATENCY],
    });
  });

  test("interaction の配送と API の応答を、範囲から選んだ時間だけ遅らせてログに残す", async () => {
    const { simulator, slept } = setupDelayed();
    await simulator.handleAction({ kind: "set-latency", latency: LATENCY });

    await simulator.handleDiscordApi("PUT", "/applications/1/commands", [
      { name: "ping", description: "" },
    ]);
    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "ping",
    });

    expect({
      slept,
      logs: simulator.getState().logs.map((entry) => [entry.summary, entry.delayMs]),
    }).toStrictEqual({
      slept: [500, 150],
      logs: [
        ["コマンドを登録しました（1 件）", 500],
        ["/ping", 150],
        ["応答 200", 0],
      ],
    });
  });

  test("遅延が 0 なら待たない", async () => {
    const { simulator, slept } = setupDelayed();

    await simulator.handleDiscordApi("GET", "/applications/1/commands", undefined);

    expect(slept).toStrictEqual([]);
  });
});

describe("応答を待っている間", () => {
  test("Bot の最初の応答が返るまで、操作した部品の interaction を pending にする（ログを消しても残す）", async () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const gate = Promise.withResolvers<void>();
    const simulator = createSimulator({
      botUrl: "http://bot/interactions",
      privateKey,
      publicKeyHex: "",
      fetch: async () => {
        await gate.promise;
        return Response.json({ type: 4, data: { content: "pong" } });
      },
    });
    await simulator.handleDiscordApi("PUT", "/applications/1/commands", [
      { name: "ping", description: "" },
    ]);

    const running = simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "ping",
    });
    await simulator.handleAction({ kind: "clear-logs" });
    const during = Object.values(simulator.getState().interactions).map((interaction) => ({
      kind: interaction.kind,
      channelId: interaction.channelId,
      pending: interaction.pending,
    }));
    gate.resolve();
    await running;

    expect({
      during,
      after: Object.values(simulator.getState().interactions).map((item) => item.pending),
    }).toStrictEqual({
      during: [{ kind: "command", channelId: CHANNEL, pending: true }],
      after: [false],
    });
  });

  test("modal は送信してから Bot の応答が返るまで、送信中として開いたままにする", async () => {
    const Rename = defineModal<Record<string, never>, { name: string }>("rename", (_, fields) => (
      <Modal title="名前を変更">
        <fields.TextInput name="name" label="名前" />
      </Modal>
    ));
    const Form = defineView("form", () => {
      const modal = useModal(Rename, { onSubmit: () => {} });
      return (
        <ActionRow>
          <Button onClick={() => modal.open({})}>開く</Button>
        </ActionRow>
      );
    });
    const { simulator } = setup({ form: Form });
    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "form",
    });
    const [created] = simulator.getState().messages;
    await simulator.handleAction({
      kind: "component",
      userId: TESTER,
      messageId: created?.id ?? "",
      customId: buttonOf(created, "開く"),
      componentType: 2,
    });
    const submitting: (boolean | undefined)[] = [];
    const unsubscribe = simulator.subscribe((state) =>
      submitting.push(state.modals[TESTER]?.submitting),
    );

    await simulator.handleAction({ kind: "modal-submit", userId: TESTER, values: { name: "a" } });
    unsubscribe();

    expect({ first: submitting[0], last: submitting.at(-1) }).toStrictEqual({
      first: true,
      last: undefined,
    });
  });
});

describe("本人にだけ見えるメッセージを閉じる", () => {
  test("本人だけが閉じられ、誰にでも見えるメッセージは閉じられない", async () => {
    const { simulator } = setup({ counter: Counter });
    await simulator.handleAction({
      kind: "command",
      userId: TESTER,
      channelId: CHANNEL,
      name: "counter",
    });
    const [created] = simulator.getState().messages;
    // ほかの人が押すと、その人にだけ見えるエラーが届く
    await simulator.handleAction({
      kind: "component",
      userId: OTHER,
      messageId: created?.id ?? "",
      customId: buttonOf(created, "\\+1"),
      componentType: 2,
    });
    const [, ephemeral] = simulator.getState().messages;

    await simulator.handleAction({
      kind: "dismiss",
      userId: TESTER,
      messageId: ephemeral?.id ?? "",
    });
    const byOther = simulator.getState().messages[1]?.dismissed;
    await simulator.handleAction({
      kind: "dismiss",
      userId: OTHER,
      messageId: ephemeral?.id ?? "",
    });
    await simulator.handleAction({ kind: "dismiss", userId: TESTER, messageId: created?.id ?? "" });

    expect({
      byOther,
      byOwner: simulator.getState().messages[1]?.dismissed,
      publicMessage: simulator.getState().messages[0]?.dismissed,
    }).toStrictEqual({ byOther: false, byOwner: true, publicMessage: false });
  });
});
