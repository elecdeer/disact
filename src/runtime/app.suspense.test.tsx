import type { APIInteractionResponse } from "discord-api-types/v10";
import { assert, describe, expect, test, vi } from "vite-plus/test";
import { ActionRow, Button, Suspense, TextDisplay, useState } from "../index.ts";
import type { DisactNode } from "../core/element.ts";
import { createComponentInteraction } from "../testing/index.ts";
import { createDisact, type Disact } from "./app.ts";
import { createBackgroundTasks } from "./background.ts";
import { createMemoryStateStore, type StateStore } from "./store.ts";
import { defineView } from "./view.ts";

/**
 * メッセージ JSON 内の TextDisplay の内容を取り出す。
 */
const textsOf = (data: unknown): string[] =>
  [...JSON.stringify(data).matchAll(/"type":10,"content":"([^"]*)"/g)].map((m) => m[1] ?? "");

/**
 * webhook への送信を記録する fetch を作る。
 * 元のメッセージの取得には、最後に表示したメッセージ（応答か編集の内容）を返す。
 */
const createRecordingFetch = () => {
  const bodies: unknown[] = [];
  let gets = 0;
  let original: unknown = { components: [] };
  /** 指定すると、その method のリクエストをこのレスポンスで失敗させる */
  let failure: { readonly method: string; readonly status: number } | undefined;
  const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET") gets += 1;
    if (failure?.method === method) {
      return Response.json({ message: "error" }, { status: failure.status });
    }
    if (method === "GET") return Response.json(original);
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    bodies.push(body);
    if (method === "PATCH") original = body;
    return new Response(null, { status: 204 });
  });
  return {
    fetch: fetchMock,
    bodies,
    /** 元のメッセージを取得した回数 */
    gets: () => gets,
    /** 元のメッセージを、最初の応答で表示した内容にする */
    show: (message: unknown) => {
      original = message;
    },
    /** 以降の method のリクエストを status で失敗させる */
    fail: (method: string, status: number) => {
      failure = { method, status };
    },
  };
};

/**
 * 最初の応答で表示が変わったら、Discord と同じく元のメッセージに反映するよう app を包む。
 */
const trackResponses = (app: Disact, rest: ReturnType<typeof createRecordingFetch>): Disact => ({
  ...app,
  renderMessage: async (view, props, options) => {
    const message = await app.renderMessage(view, props, options);
    rest.show(message);
    return message;
  },
  dispatchComponent: async (interaction, options) => {
    const response = await app.dispatchComponent(interaction, options);
    if (response?.type === 7) rest.show(response.data);
    return response;
  },
});

/**
 * 読み込みに時間がかかる部分を Suspense で包んだ view を作る。
 */
const setup = (options: { readonly slowInitially?: boolean } = {}) => {
  const deferAfterMs = 600;
  const gate = Promise.withResolvers<void>();
  const onError = vi.fn();
  let fail = false;
  // 初回の描画（count が 0）は、slowInitially を指定しない限りすぐ終わる
  const Slow = async (props: { count: number }): Promise<DisactNode> => {
    if (props.count !== 0 || options.slowInitially === true) {
      await gate.promise;
      if (fail) throw new Error("取得に失敗しました");
    }
    return <TextDisplay>結果 {props.count}</TextDisplay>;
  };
  const Report = defineView("report", () => {
    const [count, setCount] = useState(0);
    return (
      <>
        <TextDisplay>集計 {count}</TextDisplay>
        <Suspense
          fallback={
            <>
              <TextDisplay>集計中</TextDisplay>
              <ActionRow>
                <Button onClick={() => setCount(-1)}>キャンセル</Button>
              </ActionRow>
            </>
          }
        >
          <Slow count={count} />
        </Suspense>
        <ActionRow>
          <Button onClick={() => setCount((c) => c + 1)}>更新</Button>
        </ActionRow>
      </>
    );
  });
  const rest = createRecordingFetch();
  const { fetch, bodies } = rest;
  const app = trackResponses(
    createDisact({ views: [Report], rest: { fetch }, deferAfterMs, onError }),
    rest,
  );
  return {
    app,
    Report,
    gate,
    bodies,
    onError,
    failContent: () => {
      fail = true;
    },
  };
};

/**
 * メッセージから、ラベルが一致するボタンの custom_id を取り出す。
 */
const customIdOf = (message: unknown, label: string): string => {
  const json = JSON.stringify(message);
  const match = new RegExp(`"label":"${label}"[^}]*"custom_id":"([^"]+)"`).exec(json);
  return match?.[1] ?? "";
};

describe("Suspense と dispatch", () => {
  test("中身が期限に間に合えば、fallback を出さずに中身で応答する", async () => {
    const { app, Report, gate, bodies } = setup();
    gate.resolve();
    const message = await app.renderMessage(Report, {});
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(message, "更新"),
        componentType: 2,
        message,
      }),
      tasks,
    );
    await tasks.drain();

    expect({ initial: textsOf(response), edits: bodies.length }).toStrictEqual({
      initial: ["集計 1", "結果 1"],
      edits: 0,
    });
  });

  test("期限を過ぎると fallback で応答し、中身ができしだい編集で差し替える", async () => {
    const { app, Report, gate, bodies } = setup();
    const message = await app.renderMessage(Report, {});
    const tasks = createBackgroundTasks();

    const responding = app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(message, "更新"),
        componentType: 2,
        message,
      }),
      tasks,
    );
    const response = await responding;
    gate.resolve();
    await tasks.drain();

    expect({ initial: textsOf(response), edits: bodies.map(textsOf) }).toStrictEqual({
      initial: ["集計 1", "集計中"],
      edits: [["集計 1", "結果 1"]],
    });
  });

  test("fallback に置いたボタンも押せる", async () => {
    const { app, Report, gate } = setup();
    const message = await app.renderMessage(Report, {});
    const loading = await app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(message, "更新"),
        componentType: 2,
        message,
      }),
    );
    const loadingMessage = loading?.type === 7 ? { ...message, ...loading.data } : message;
    gate.resolve();

    const response = await app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(loadingMessage, "キャンセル"),
        componentType: 2,
        message: loadingMessage,
      }),
    );

    expect({ loading: textsOf(loading), canceled: textsOf(response) }).toStrictEqual({
      loading: ["集計 1", "集計中"],
      canceled: ["集計 -1", "結果 -1"],
    });
  });

  test("差し替える前に中身の描画が失敗したら onError に渡し、fallback のままにする", async () => {
    const { app, Report, gate, bodies, onError, failContent } = setup();
    const message = await app.renderMessage(Report, {});
    failContent();
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(
      createComponentInteraction({
        customId: customIdOf(message, "更新"),
        componentType: 2,
        message,
      }),
      tasks,
    );
    gate.resolve();
    await tasks.drain();

    expect({
      initial: textsOf(response),
      edits: bodies.length,
      errors: onError.mock.calls.map(([error]) => String(error)),
    }).toStrictEqual({
      initial: ["集計 1", "集計中"],
      edits: 0,
      errors: ["Error: 取得に失敗しました"],
    });
  });
});

describe("Suspense と renderMessage", () => {
  test("deadline と onUpdate を渡すと、fallback で返して中身ができたら onUpdate で送る", async () => {
    const { app, Report, gate } = setup({ slowInitially: true });
    const onUpdate = vi.fn(async (_message: unknown) => {});
    const tasks = createBackgroundTasks();

    const message = await app.renderMessage(
      Report,
      {},
      { deadline: Date.now(), onUpdate, waitUntil: tasks.waitUntil },
    );
    gate.resolve();
    await tasks.drain();

    expect({
      initial: textsOf(message),
      updates: onUpdate.mock.calls.map(([updated]) => textsOf(updated)),
    }).toStrictEqual({ initial: ["集計 0", "集計中"], updates: [["集計 0", "結果 0"]] });
  });

  test("inline の view で、送ったメッセージが別の操作で変わっていたら onUpdate を呼ばない", async () => {
    const { app, Report, gate } = setup({ slowInitially: true });
    const onUpdate = vi.fn(async (_message: unknown) => {});
    const tasks = createBackgroundTasks();
    let current: unknown;

    const message = await app.renderMessage(
      Report,
      {},
      {
        deadline: Date.now(),
        onUpdate,
        waitUntil: tasks.waitUntil,
        fetchCurrent: async () => ({ components: [current] }),
      },
    );
    // 別の操作で、ボタンの custom_id（state）が変わった
    current = { type: 2, custom_id: "changed" };
    gate.resolve();
    await tasks.drain();

    expect({ initial: textsOf(message), updates: onUpdate.mock.calls.length }).toStrictEqual({
      initial: ["集計 0", "集計中"],
      updates: 0,
    });
  });

  test("操作できる部品の無い view では、今のメッセージを取得せずに onUpdate を呼ぶ", async () => {
    const gate = Promise.withResolvers<void>();
    const Slow = async (): Promise<DisactNode> => {
      await gate.promise;
      return <TextDisplay>結果</TextDisplay>;
    };
    const Plain = defineView("plain", () => (
      <Suspense fallback={<TextDisplay>集計中</TextDisplay>}>
        <Slow />
      </Suspense>
    ));
    const app = createDisact({ views: [Plain] });
    const onUpdate = vi.fn(async (_message: unknown) => {});
    const fetchCurrent = vi.fn(async () => ({ components: [] }));
    const tasks = createBackgroundTasks();

    await app.renderMessage(
      Plain,
      {},
      { deadline: Date.now(), onUpdate, waitUntil: tasks.waitUntil, fetchCurrent },
    );
    gate.resolve();
    await tasks.drain();

    expect({
      updates: onUpdate.mock.calls.map(([updated]) => textsOf(updated)),
      fetched: fetchCurrent.mock.calls.length,
    }).toStrictEqual({ updates: [["結果"]], fetched: 0 });
  });

  test("onUpdate が無ければ中身ができるまで待つ", async () => {
    const { app, Report, gate } = setup({ slowInitially: true });

    const rendering = app.renderMessage(Report, {}, { deadline: Date.now() });
    gate.resolve();

    expect(textsOf(await rendering)).toStrictEqual(["集計 0", "結果 0"]);
  });
});

/**
 * id ごとに描画の完了を制御できる、読み込みに時間がかかるコンポーネントを作る。
 */
const createLoader = () => {
  const gates = new Map<string, PromiseWithResolvers<void>>();
  const gateOf = (id: string): PromiseWithResolvers<void> => {
    const existing = gates.get(id);
    if (existing !== undefined) return existing;
    const created = Promise.withResolvers<void>();
    gates.set(id, created);
    return created;
  };
  const Load = async (props: {
    id: string;
    onAction: () => void;
    children?: DisactNode;
  }): Promise<DisactNode> => {
    await gateOf(props.id).promise;
    return (
      <>
        <TextDisplay>{props.id}</TextDisplay>
        <ActionRow>
          <Button onClick={props.onAction}>{`${props.id} の操作`}</Button>
        </ActionRow>
        {props.children}
      </>
    );
  };
  return {
    Load,
    /** 中身の描画を終わらせる */
    release: (...ids: string[]) => {
      for (const id of ids) gateOf(id).resolve();
    },
    /** 中身の描画が終わるまで待つ（コンポーネントの中で使う） */
    wait: (id: string) => gateOf(id).promise,
    /** 中身の描画を失敗させる */
    fail: (id: string, error: Error) => gateOf(id).reject(error),
    /** 次の描画から、中身が終わらないようにする */
    hold: (id: string) => {
      gates.set(id, Promise.withResolvers<void>());
    },
  };
};

/**
 * 2 つの Suspense を持つ view を作る。中身の id は `a{count}` と `b{count}` になる。
 */
const setupDashboard = (
  options: {
    readonly storage?: "inline" | "store";
    readonly store?: StateStore;
  } = {},
) => {
  const loader = createLoader();
  const { Load } = loader;
  // 初回の描画はすぐ終わる
  loader.release("a0", "b0");
  const Dashboard = defineView({ name: "dashboard", storage: options.storage ?? "inline" }, () => {
    const [count, setCount] = useState(0);
    return (
      <>
        <TextDisplay>{`count ${count}`}</TextDisplay>
        <Suspense
          fallback={
            <>
              <TextDisplay>a 読み込み中</TextDisplay>
              <ActionRow>
                <Button onClick={() => setCount(-1)}>やめる</Button>
              </ActionRow>
            </>
          }
        >
          <Load id={`a${count}`} onAction={() => setCount((c) => c + 10)} />
        </Suspense>
        <Suspense fallback={<TextDisplay>b 読み込み中</TextDisplay>}>
          <Load id={`b${count}`} onAction={() => setCount((c) => c + 10)} />
        </Suspense>
        <ActionRow>
          <Button onClick={() => setCount((c) => c + 1)}>更新</Button>
        </ActionRow>
      </>
    );
  });
  const rest = createRecordingFetch();
  const { fetch, bodies, gets } = rest;
  const onError = vi.fn();
  const app = trackResponses(
    createDisact({
      views: [Dashboard],
      store: options.store ?? createMemoryStateStore(),
      rest: { fetch },
      deferAfterMs: 600,
      onError,
    }),
    rest,
  );
  return { app, Dashboard, loader, bodies, gets, onError, rest };
};

/**
 * ラベルが一致するボタンを押す interaction を作る。
 */
const press = (message: unknown, label: string) =>
  createComponentInteraction({
    customId: customIdOf(message, label),
    componentType: 2,
    // 応答のメッセージをそのまま次の操作の元のメッセージとして使う
    message: message as Parameters<typeof createComponentInteraction>[0]["message"],
  });

/**
 * 応答から、更新後のメッセージを取り出す。
 */
const messageOf = (response: APIInteractionResponse | undefined) => {
  assert(response?.type === 7 && response.data !== undefined);
  return {
    flags: response.data.flags ?? 0,
    components: response.data.components ?? [],
    allowed_mentions: { parse: [] },
  };
};

describe("Suspense の中身を待つ間の競合", () => {
  test("複数の中身が近いタイミングでできたら、1 回の編集にまとめて送る", async () => {
    const { app, Dashboard, loader, bodies, gets } = setupDashboard();
    const message = await app.renderMessage(Dashboard, {});
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(press(message, "更新"), tasks);
    loader.release("a1", "b1");
    await tasks.drain();

    expect({
      initial: textsOf(response),
      edits: bodies.map(textsOf),
      gets: gets(),
    }).toStrictEqual({
      initial: ["count 1", "a 読み込み中", "b 読み込み中"],
      edits: [["count 1", "a1", "b1"]],
      // inline の view なので、編集の前に 1 回だけ元のメッセージを確かめる
      gets: 1,
    });
  });

  test("複数の中身が離れたタイミングでできたら、できた順に編集する", async () => {
    const { app, Dashboard, loader, bodies } = setupDashboard();
    const message = await app.renderMessage(Dashboard, {});
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(press(message, "更新"), tasks);
    loader.release("a1");
    await vi.waitFor(() => expect(bodies).toHaveLength(1));
    loader.release("b1");
    await tasks.drain();

    expect({ initial: textsOf(response), edits: bodies.map(textsOf) }).toStrictEqual({
      initial: ["count 1", "a 読み込み中", "b 読み込み中"],
      edits: [
        ["count 1", "a1", "b 読み込み中"],
        ["count 1", "a1", "b1"],
      ],
    });
  });

  test("一部の中身だけ失敗したら、失敗したものは fallback のまま、できたものだけ差し替える", async () => {
    const { app, Dashboard, loader, bodies, onError } = setupDashboard();
    const message = await app.renderMessage(Dashboard, {});
    const tasks = createBackgroundTasks();

    await app.dispatchComponent(press(message, "更新"), tasks);
    loader.fail("a1", new Error("a の取得に失敗しました"));
    loader.release("b1");
    await tasks.drain();

    expect({
      edits: bodies.map(textsOf),
      errors: onError.mock.calls.map(([error]) => String(error)),
    }).toStrictEqual({
      edits: [["count 1", "a 読み込み中", "b1"]],
      errors: ["Error: a の取得に失敗しました"],
    });
  });

  test("描画の後、応答するまでの間に中身ができたら、その中身で応答し、同じ内容の編集は送らない", async () => {
    const memory = createMemoryStateStore();
    const saving = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let gated = false;
    // dispatch での保存の途中で止め、その間に中身を終わらせる
    const store: StateStore = {
      load: (id) => memory.load(id),
      save: async (id, snapshot, revision) => {
        if (gated) {
          saving.resolve();
          await resume.promise;
        }
        return memory.save(id, snapshot, revision);
      },
    };
    const { app, Dashboard, loader, bodies } = setupDashboard({ storage: "store", store });
    const message = await app.renderMessage(Dashboard, {});
    gated = true;
    const tasks = createBackgroundTasks();

    const responding = app.dispatchComponent(press(message, "更新"), tasks);
    await saving.promise;
    loader.release("a1", "b1");
    // 中身の描画が終わるのを待ってから保存を再開する
    await new Promise((resolve) => setTimeout(resolve, 10));
    gated = false;
    resume.resolve();
    const response = await responding;
    await tasks.drain();

    expect({ initial: textsOf(response), edits: bodies.map(textsOf) }).toStrictEqual({
      initial: ["count 1", "a1", "b1"],
      edits: [],
    });
  });

  test("Suspense の中身にあるボタンは、中身の描画が応答の期限を過ぎても押せる", async () => {
    const { app, Dashboard, loader, bodies } = setupDashboard();
    const message = await app.renderMessage(Dashboard, {});
    // 押したときの描画では、ボタンを含む中身がなかなか終わらない
    loader.hold("a0");
    loader.release("a10", "b10");
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(press(message, "a0 の操作"), tasks);
    loader.release("a0");
    await tasks.drain();

    expect({ initial: response, edits: bodies.map(textsOf) }).toStrictEqual({
      initial: { type: 6 },
      edits: [["count 10", "a10", "b10"]],
    });
  });

  test.each(["store", "inline"] as const)(
    "storage: %s で、中身を待つ間に別の操作で表示が変わったら、古い中身で上書きしない",
    async (storage) => {
      const { app, Dashboard, loader, bodies } = setupDashboard({ storage });
      const message = await app.renderMessage(Dashboard, {});
      loader.release("a-1", "b-1");
      const tasks = createBackgroundTasks();

      const loading = await app.dispatchComponent(press(message, "更新"), tasks);
      const canceled = await app.dispatchComponent(press(messageOf(loading), "やめる"), tasks);
      loader.release("a1", "b1");
      await tasks.drain();

      expect({
        loading: textsOf(loading),
        canceled: textsOf(canceled),
        edits: bodies.map(textsOf),
      }).toStrictEqual({
        loading: ["count 1", "a 読み込み中", "b 読み込み中"],
        canceled: ["count -1", "a-1", "b-1"],
        edits: [],
      });
    },
  );
});

/**
 * 本人にだけ見えるエラーのメッセージ（追加のメッセージ）を取り出す。
 */
const followupsOf = (bodies: readonly unknown[]): unknown[] =>
  bodies.filter((body) => typeof body === "object" && body !== null && "content" in body);

describe("自分の応答が Discord に反映される前の差し替え", () => {
  test("最初の応答が反映される前に中身ができても、反映されたら中身で編集する", async () => {
    const { app, Dashboard, loader, bodies, rest } = setupDashboard();
    const message = await app.renderMessage(Dashboard, {});
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(press(message, "更新"), tasks);
    // Discord が応答をまだ反映しておらず、元のメッセージは押される前のまま
    rest.show(message);
    loader.release("a1", "b1");
    await new Promise((resolve) => setTimeout(resolve, 400));
    rest.show(messageOf(response));
    await tasks.drain();

    expect(bodies.map(textsOf)).toStrictEqual([["count 1", "a1", "b1"]]);
  });
});

describe("差し替えの最中に Discord API が失敗した場合", () => {
  test("編集が失敗したら onError に渡し、操作は反映済みなのでエラーのメッセージは送らない", async () => {
    const { app, Dashboard, loader, bodies, onError, rest } = setupDashboard();
    const message = await app.renderMessage(Dashboard, {});
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(press(message, "更新"), tasks);
    rest.fail("PATCH", 500);
    loader.release("a1", "b1");
    await tasks.drain();

    expect({
      initial: textsOf(response),
      followups: followupsOf(bodies),
      errors: onError.mock.calls.map(([error]) => (error as Error).name),
    }).toStrictEqual({
      initial: ["count 1", "a 読み込み中", "b 読み込み中"],
      followups: [],
      errors: ["DiscordApiError"],
    });
  });

  test("元のメッセージの取得が失敗したら onError に渡し、編集もエラーのメッセージも送らない", async () => {
    const { app, Dashboard, loader, bodies, onError, rest } = setupDashboard();
    const message = await app.renderMessage(Dashboard, {});
    const tasks = createBackgroundTasks();

    await app.dispatchComponent(press(message, "更新"), tasks);
    rest.fail("GET", 404);
    loader.release("a1", "b1");
    await tasks.drain();

    expect({
      bodies,
      errors: onError.mock.calls.map(([error]) => (error as Error).name),
    }).toStrictEqual({ bodies: [], errors: ["DiscordApiError"] });
  });

  test("renderMessage の onUpdate が失敗したら onError に渡す", async () => {
    const { app, Report, gate, onError } = setup({ slowInitially: true });
    const tasks = createBackgroundTasks();

    await app.renderMessage(
      Report,
      {},
      {
        deadline: Date.now(),
        onUpdate: async () => {
          throw new Error("編集に失敗しました");
        },
        waitUntil: tasks.waitUntil,
      },
    );
    gate.resolve();
    await tasks.drain();

    expect(onError.mock.calls.map(([error]) => String(error))).toStrictEqual([
      "Error: 編集に失敗しました",
    ]);
  });
});

/**
 * Suspense の中身の中に、もう 1 つ Suspense がある view を作る。
 * 外側の中身の id は `o{count}`、内側は `i{count}` になる。
 */
const setupNested = () => {
  const loader = createLoader();
  const { Load } = loader;
  // 初回の描画はすぐ終わる
  loader.release("o0", "i0");
  const Nested = defineView("nested", () => {
    const [count, setCount] = useState(0);
    return (
      <>
        <TextDisplay>{`count ${count}`}</TextDisplay>
        <Suspense fallback={<TextDisplay>外側 読み込み中</TextDisplay>}>
          <Load id={`o${count}`} onAction={() => setCount((c) => c + 100)}>
            <Suspense fallback={<TextDisplay>内側 読み込み中</TextDisplay>}>
              <Load id={`i${count}`} onAction={() => setCount((c) => c + 10)} />
            </Suspense>
          </Load>
        </Suspense>
        <ActionRow>
          <Button onClick={() => setCount((c) => c + 1)}>更新</Button>
        </ActionRow>
      </>
    );
  });
  const rest = createRecordingFetch();
  const onError = vi.fn();
  const app = trackResponses(
    createDisact({ views: [Nested], rest: { fetch: rest.fetch }, deferAfterMs: 600, onError }),
    rest,
  );
  return { app, Nested, loader, bodies: rest.bodies, onError };
};

describe("入れ子の Suspense", () => {
  test("外側の中身が期限後にでき、内側の中身がさらに遅れたら、外側、内側の順に編集する", async () => {
    const { app, Nested, loader, bodies } = setupNested();
    const message = await app.renderMessage(Nested, {});
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(press(message, "更新"), tasks);
    loader.release("o1");
    await vi.waitFor(() => expect(bodies).toHaveLength(1));
    loader.release("i1");
    await tasks.drain();

    expect({ initial: textsOf(response), edits: bodies.map(textsOf) }).toStrictEqual({
      initial: ["count 1", "外側 読み込み中"],
      edits: [
        ["count 1", "o1", "内側 読み込み中"],
        ["count 1", "o1", "i1"],
      ],
    });
  });

  test("外側と内側の中身が近いタイミングでできたら、1 回の編集にまとめる", async () => {
    const { app, Nested, loader, bodies } = setupNested();
    const message = await app.renderMessage(Nested, {});
    const tasks = createBackgroundTasks();

    await app.dispatchComponent(press(message, "更新"), tasks);
    loader.release("o1", "i1");
    await tasks.drain();

    expect(bodies.map(textsOf)).toStrictEqual([["count 1", "o1", "i1"]]);
  });

  test("外側の中身が期限後にでき、その中の内側の中身がすぐ失敗したら、外側ごと fallback のままにする", async () => {
    const { app, Nested, loader, bodies, onError } = setupNested();
    const message = await app.renderMessage(Nested, {});
    const tasks = createBackgroundTasks();

    await app.dispatchComponent(press(message, "更新"), tasks);
    // 内側の失敗は Suspense では捕まえず、外側の中身の失敗として伝わる（捕まえるのは ErrorBoundary）
    loader.fail("i1", new Error("内側の取得に失敗しました"));
    loader.release("o1");
    await tasks.drain();

    expect({
      edits: bodies.length,
      errors: onError.mock.calls.map(([error]) => String(error)),
    }).toStrictEqual({ edits: 0, errors: ["Error: 内側の取得に失敗しました"] });
  });

  test("外側の中身を差し替えた後に内側の中身の描画が失敗したら、内側は fallback のままにする", async () => {
    const { app, Nested, loader, bodies, onError } = setupNested();
    const message = await app.renderMessage(Nested, {});
    const tasks = createBackgroundTasks();

    await app.dispatchComponent(press(message, "更新"), tasks);
    loader.release("o1");
    await vi.waitFor(() => expect(bodies).toHaveLength(1));
    loader.fail("i1", new Error("内側の取得に失敗しました"));
    await tasks.drain();

    expect({
      edits: bodies.map(textsOf),
      errors: onError.mock.calls.map(([error]) => String(error)),
    }).toStrictEqual({
      edits: [["count 1", "o1", "内側 読み込み中"]],
      errors: ["Error: 内側の取得に失敗しました"],
    });
  });

  test("外側も内側も描画が遅くても、内側の中身にあるボタンを押せる", async () => {
    const { app, Nested, loader } = setupNested();
    const message = await app.renderMessage(Nested, {});
    // 押したときの描画では、外側も内側もなかなか終わらない
    loader.hold("o0");
    loader.hold("i0");
    loader.release("o10", "i10");

    const responding = app.dispatchComponent(press(message, "i0 の操作"));
    await new Promise((resolve) => setTimeout(resolve, 150));
    loader.release("o0");
    await new Promise((resolve) => setTimeout(resolve, 50));
    loader.release("i0");
    const response = await responding;

    expect({ type: response?.type, texts: textsOf(response) }).toStrictEqual({
      type: 7,
      texts: ["count 10", "o10", "i10"],
    });
  });

  test("fallback の中の Suspense は、外側の中身ができたら待たず、編集もしない", async () => {
    const loader = createLoader();
    const { Load } = loader;
    loader.release("o0");
    const Fallback = defineView("fallback-nested", () => {
      const [count, setCount] = useState(0);
      return (
        <>
          <Suspense
            fallback={
              <Suspense fallback={<TextDisplay>準備中</TextDisplay>}>
                <Load id="f" onAction={() => {}} />
              </Suspense>
            }
          >
            <Load id={`o${count}`} onAction={() => {}} />
          </Suspense>
          <ActionRow>
            <Button onClick={() => setCount((c) => c + 1)}>更新</Button>
          </ActionRow>
        </>
      );
    });
    const rest = createRecordingFetch();
    const app = trackResponses(
      createDisact({ views: [Fallback], rest: { fetch: rest.fetch }, deferAfterMs: 600 }),
      rest,
    );
    const message = await app.renderMessage(Fallback, {});
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(press(message, "更新"), tasks);
    loader.release("o1");
    await vi.waitFor(() => expect(rest.bodies).toHaveLength(1));
    // 表示されなくなった fallback の中身ができても、編集しない
    loader.release("f");
    await tasks.drain();

    expect({ initial: textsOf(response), edits: rest.bodies.map(textsOf) }).toStrictEqual({
      initial: ["準備中"],
      edits: [["o1"]],
    });
  });

  test("表示されなくなった fallback の中身が終わらなくても、差し替えの処理は終わる", async () => {
    const loader = createLoader();
    const { Load } = loader;
    const Fallback = defineView("fallback-hang", () => (
      <Suspense
        timeout={0}
        fallback={
          <Suspense fallback={<TextDisplay>準備中</TextDisplay>}>
            <Load id="f" onAction={() => {}} />
          </Suspense>
        }
      >
        <Load id="o" onAction={() => {}} />
      </Suspense>
    ));
    const app = createDisact({ views: [Fallback] });
    const onUpdate = vi.fn(async (_message: unknown) => {});
    const tasks = createBackgroundTasks();

    await app.renderMessage(
      Fallback,
      {},
      { deadline: Date.now(), onUpdate, waitUntil: tasks.waitUntil },
    );
    loader.release("o");
    // f は最後まで終わらない
    await tasks.drain();

    expect(onUpdate.mock.calls.map(([updated]) => textsOf(updated))).toStrictEqual([["o"]]);
  });
});

describe("ボタンを探す描画と応答の描画をまたぐ Suspense の中身", () => {
  test("両方の描画で中身が遅れても、中身の中の state を失わない", async () => {
    const loader = createLoader();
    loader.release("c0");
    /** 中身の描画を少し遅らせる */
    const Delay = async (props: { children?: DisactNode }): Promise<DisactNode> => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return props.children;
    };
    const Counter = async (props: { gate: string }): Promise<DisactNode> => {
      const [n, setN] = useState(0);
      await loader.wait(props.gate);
      return (
        <>
          <TextDisplay>{`n ${n}`}</TextDisplay>
          <ActionRow>
            <Button onClick={() => setN((value) => value + 5)}>増やす</Button>
          </ActionRow>
        </>
      );
    };
    const Keeper = defineView("keeper", () => {
      const [count, setCount] = useState(0);
      return (
        <>
          <Suspense fallback={<TextDisplay>読み込み中</TextDisplay>}>
            <Delay>
              <Counter gate={`c${count}`} />
            </Delay>
          </Suspense>
          <ActionRow>
            <Button onClick={() => setCount((c) => c + 1)}>更新</Button>
          </ActionRow>
        </>
      );
    });
    const rest = createRecordingFetch();
    const app = trackResponses(
      createDisact({ views: [Keeper], rest: { fetch: rest.fetch }, deferAfterMs: 600 }),
      rest,
    );
    const message = await app.renderMessage(Keeper, {});
    const increased = messageOf(await app.dispatchComponent(press(message, "増やす")));
    // ボタンを探す描画（count 0）でも、応答の描画（count 1）でも、中身が期限に間に合わない
    loader.hold("c0");
    const tasks = createBackgroundTasks();

    const response = await app.dispatchComponent(press(increased, "更新"), tasks);
    loader.release("c0", "c1");
    await tasks.drain();

    expect({
      increased: textsOf(increased),
      initial: textsOf(response),
      edits: rest.bodies.map(textsOf),
    }).toStrictEqual({
      increased: ["n 5"],
      initial: ["読み込み中"],
      edits: [["n 5"]],
    });
  });
});
