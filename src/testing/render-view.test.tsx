import { describe, expect, test } from "vite-plus/test";
import {
  ActionRow,
  Button,
  type CommandContext,
  Container,
  defineCommand,
  defineModal,
  defineView,
  File,
  MenuItem,
  Message,
  Modal,
  mdText,
  Option,
  OverflowMenu,
  Section,
  StringSelect,
  Suspense,
  TextDisplay,
  TextInputField,
  Thumbnail,
  useModal,
  useInteraction,
  useState,
} from "../index.ts";
import type { DisactNode } from "../core/element.ts";
import { fileBlob } from "../runtime/message-body.ts";
import { decodeCustomId, TEST_USER } from "./index.ts";
import { renderCommand, renderView } from "./render-view.ts";

const OTHER_USER = { ...TEST_USER, id: "100000000000000002", username: "other" };

const Counter = defineView("counter", (props: { label: string }) => {
  const [count, setCount] = useState(0);
  return (
    <>
      <TextDisplay>
        {props.label}: {count}
      </TextDisplay>
      <ActionRow>
        <Button onClick={() => setCount((c) => c + 1)}>+1</Button>
        <Button disabled={count === 0} onClick={() => setCount(0)}>
          リセット
        </Button>
      </ActionRow>
    </>
  );
});

describe("renderView", () => {
  test("表示内容でボタンを探して押し、表示の変化を確かめられる", async () => {
    const { screen, user } = await renderView(Counter, { label: "回数" });

    await user.click("+1");
    await user.click(screen.getButton("+1"));

    expect({
      text: screen.getByText(/回数: \d/),
      reset: screen.getButton("リセット").disabled,
    }).toStrictEqual({ text: "回数: 2", reset: false });
  });

  test("値が undefined のプロパティを持つ props でも、操作が期限切れにならない", async () => {
    const Search = defineView("search", (props: { query: string; filter?: string }) => {
      const [count, setCount] = useState(0);
      return (
        <>
          <TextDisplay>
            {props.query} {props.filter ?? "なし"}: {count}
          </TextDisplay>
          <ActionRow>
            <Button onClick={() => setCount((c) => c + 1)}>+1</Button>
          </ActionRow>
        </>
      );
    });
    const { screen, user } = await renderView(Search, { query: "a", filter: undefined });

    await user.click("+1");

    expect({ text: screen.getByText(/^a/), ephemerals: screen.ephemerals() }).toStrictEqual({
      text: "a なし: 1",
      ephemerals: [],
    });
  });

  test("値が undefined のプロパティだけが違う state は、初期値と同じとみなして custom_id に入れない", async () => {
    const Filter = defineView("filter", () => {
      const [filter, setFilter] = useState<{ a: number; b?: number }>({ a: 1 });
      return (
        <>
          <TextDisplay>a: {filter.a}</TextDisplay>
          <ActionRow>
            <Button onClick={() => setFilter({ a: 1, b: undefined })}>戻す</Button>
          </ActionRow>
        </>
      );
    });
    const { screen, user } = await renderView(Filter, {});

    await user.click("戻す");

    // 押したボタンの custom_id。メッセージの中でボタンは 1 つだけ
    const customId = /"custom_id":"([^"]+)"/.exec(JSON.stringify(screen.message))?.[1] ?? "";
    expect(decodeCustomId(customId)?.payload).toStrictEqual({
      kind: "inline",
      snapshot: { props: {}, state: {} },
    });
  });

  test("getAll… は一致するものをすべて表示順に返し、何番目かで選んで押せる", async () => {
    const List = defineView("todo-rows", () => {
      const [done, setDone] = useState<readonly string[]>([]);
      return (
        <>
          {["牛乳", "卵"].map((item) => (
            <Section
              key={item}
              accessory={<Button onClick={() => setDone((d) => [...d, item])}>完了</Button>}
            >
              <TextDisplay>{item}</TextDisplay>
            </Section>
          ))}
          <TextDisplay>完了: {done.join("・")}</TextDisplay>
        </>
      );
    });
    const { screen, user } = await renderView(List, {});

    await user.click(screen.getAllButtons("完了")[1] ?? screen.getButton("完了"));

    expect({
      buttons: screen.getAllButtons("完了").length,
      queryAll: screen.queryAllButtons("削除"),
      texts: screen.getAllByText(/^完了/),
      found: await screen.findAllByText(/^(牛乳|卵)$/),
    }).toStrictEqual({
      buttons: 2,
      queryAll: [],
      texts: ["完了: 卵"],
      found: ["牛乳", "卵"],
    });
    expect(() => screen.getAllButtons("削除")).toThrowError("ボタン 削除 が見つかりません");
  });

  test("文字列は全体で照合し、exact: false なら部分一致で大文字と小文字を区別しない", async () => {
    const { screen } = await renderView(Counter, { label: "Count" });

    expect({
      exact: screen.queryByText("Count"),
      whole: screen.queryByText("  Count:   0 "),
      partial: screen.queryByText("count", { exact: false }),
      regexp: screen.queryByText(/^Count/),
    }).toStrictEqual({
      exact: undefined,
      whole: "Count: 0",
      partial: "Count: 0",
      regexp: "Count: 0",
    });
  });

  test("1 つを探すクエリは、複数に一致したら現在の表示を含めた例外にする", async () => {
    const Twice = defineView("twice", () => (
      <ActionRow>
        <Button onClick={() => {}}>削除</Button>
        <Button onClick={() => {}}>削除</Button>
      </ActionRow>
    ));
    const { screen, user } = await renderView(Twice, {});

    expect(() => screen.getButton("削除")).toThrowError(
      "ボタン 削除 が 2 個あります。getAll... で取り出して選ぶか、照合を絞ってください。\n\n[ActionRow]",
    );
    expect(() => screen.queryButton("削除")).toThrowError("2 個あります");
    await expect(screen.findButton("削除")).rejects.toThrowError("2 個あります");
    await expect(user.click("削除")).rejects.toThrowError("2 個あります");
  });

  test("ラベルで押すときはボタンだけを探し、メニューの項目は取り出して押す", async () => {
    const Menu = defineView("menu-only", () => {
      const [action, setAction] = useState("なし");
      return (
        <>
          <TextDisplay>操作: {action}</TextDisplay>
          <ActionRow>
            <OverflowMenu>
              <MenuItem onClick={() => setAction("削除")}>削除</MenuItem>
            </OverflowMenu>
          </ActionRow>
        </>
      );
    });
    const { screen, user } = await renderView(Menu, {});

    await expect(user.click("削除")).rejects.toThrowError("ボタン 削除 が見つかりません");
    await user.click(screen.getMenuItem("削除"));

    expect(screen.texts()).toStrictEqual(["操作: 削除"]);
  });

  test("見つからなければ、現在の表示を含めた例外にする", async () => {
    const { screen } = await renderView(Counter, { label: "回数" });

    expect(() => screen.getByText("存在しない")).toThrowError(
      "テキスト 存在しない が見つかりません。\n\n回数: 0\n[ActionRow]\n  [Button secondary] +1\n  [Button secondary disabled] リセット",
    );
  });

  test("無効なボタンは押せない", async () => {
    const { user } = await renderView(Counter, { label: "回数" });

    await expect(user.click("リセット")).rejects.toThrowError(
      "ボタン リセット は無効になっています",
    );
  });

  test("debug でメッセージの構造をテキストで確認できる", async () => {
    const Layout = defineView("layout", () => (
      <Container>
        <TextDisplay>{mdText`## 見出し\n本文`}</TextDisplay>
        <Section accessory={<Thumbnail url="https://example.com/a.png" />}>
          <TextDisplay>説明</TextDisplay>
        </Section>
        <ActionRow>
          <StringSelect placeholder="色" value={["red"]}>
            <Option value="red">赤</Option>
            <Option value="blue">青</Option>
          </StringSelect>
        </ActionRow>
      </Container>
    ));

    const { screen } = await renderView(Layout, {});

    expect(screen.debug()).toBe(
      [
        "[Container]",
        "  ## 見出し",
        "  本文",
        "  [Section]",
        "    説明",
        "    accessory: [Thumbnail https://example.com/a.png]",
        "  [ActionRow]",
        '    [StringSelect "色"] 赤* / 青',
      ].join("\n"),
    );
  });

  test("セレクトメニューで値を選べる", async () => {
    const Picker = defineView("picker", () => {
      const [color, setColor] = useState("なし");
      return (
        <>
          <TextDisplay>選択: {color}</TextDisplay>
          <ActionRow>
            <StringSelect placeholder="色" onSelect={([value]) => setColor(value ?? "なし")}>
              <Option value="red">赤</Option>
              <Option value="blue">青</Option>
            </StringSelect>
          </ActionRow>
        </>
      );
    });
    const { screen, user } = await renderView(Picker, {});

    await user.select("色", ["blue"]);

    expect(screen.texts()).toStrictEqual(["選択: blue"]);
  });

  test("Suspense の差し替えを findByText で待てる", async () => {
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

    const { screen } = await renderView(Report, {});
    const before = screen.texts();
    gate.resolve();
    const after = await screen.findByText("結果");

    expect({ before, after }).toStrictEqual({ before: ["集計中"], after: "結果" });
  });

  test("最初の描画では、deferAfterMs から余裕を引いた時刻まで Suspense の中身を待つ", async () => {
    const Slow = async (): Promise<DisactNode> => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return <TextDisplay>結果</TextDisplay>;
    };
    const Report = defineView("slow-report", () => (
      <Suspense fallback={<TextDisplay>集計中</TextDisplay>}>
        <Slow />
      </Suspense>
    ));

    // 締め切りは 600 - 500 = 100 ミリ秒後なので、300 ミリ秒かかる中身は間に合わない
    const { screen } = await renderView(Report, {}, { deferAfterMs: 600 });
    const before = screen.texts();
    const after = await screen.findByText("結果");

    expect({ before, after }).toStrictEqual({ before: ["集計中"], after: "結果" });
  });

  test("flush で途中の表示を出し、残りは webhook での編集で反映される", async () => {
    const gate = Promise.withResolvers<void>();
    const Job = defineView("job", () => {
      const [status, setStatus] = useState("待機中");
      return (
        <>
          <TextDisplay>{status}</TextDisplay>
          <ActionRow>
            <Button
              onClick={async (event) => {
                setStatus("処理中");
                await event.flush();
                await gate.promise;
                setStatus("完了");
              }}
            >
              実行
            </Button>
          </ActionRow>
        </>
      );
    });
    const { screen, user, settle } = await renderView(Job, {});

    await user.click("実行");
    const during = screen.texts();
    gate.resolve();
    await settle();

    expect({ during, after: screen.texts() }).toStrictEqual({
      during: ["処理中"],
      after: ["完了"],
    });
  });

  test("添付ファイルを files で確かめられ、webhook での編集の添付も反映される", async () => {
    const gate = Promise.withResolvers<void>();
    const Report = defineView("attached-report", () => {
      const [version, setVersion] = useState(1);
      return (
        <Message files={[{ name: "report.txt", data: `v${version}`, description: "集計" }]}>
          <File url="attachment://report.txt" />
          <ActionRow>
            <Button
              onClick={async (event) => {
                setVersion(2);
                await event.flush();
                await gate.promise;
                setVersion(3);
              }}
            >
              更新
            </Button>
          </ActionRow>
        </Message>
      );
    });
    const { screen, user, settle } = await renderView(Report, {}, { dev: true });

    /**
     * 添付ファイルの名前と中身を読む。
     */
    const read = () =>
      Promise.all(
        screen.files().map(async (file) => [file.name, await (await fileBlob(file.data)).text()]),
      );
    const initial = await read();
    await user.click("更新");
    const flushed = await read();
    gate.resolve();
    await settle();

    expect({ initial, flushed, edited: await read(), debug: screen.debug() }).toStrictEqual({
      initial: [["report.txt", "v1"]],
      flushed: [["report.txt", "v2"]],
      edited: [["report.txt", "v3"]],
      debug: [
        "[File attachment://report.txt]",
        "[ActionRow]",
        "  [Button secondary] 更新",
        "",
        "[添付ファイル]",
        "  report.txt (集計)",
      ].join("\n"),
    });
  });

  test("reuse を指定した添付は、更新しても使い回し、中身の関数を呼び直さない", async () => {
    const gate = Promise.withResolvers<void>();
    let rendered = 0;
    /**
     * 重い生成処理の代わり。呼ばれた回数を数える。
     */
    const renderLogo = () => {
      rendered += 1;
      return "logo";
    };
    const Board = defineView("reuse-board", () => {
      const [round, setRound] = useState(1);
      return (
        <Message
          files={[
            { name: "logo.png", data: renderLogo, reuse: true },
            { name: "score.txt", data: `round ${round}` },
          ]}
        >
          <File url="attachment://logo.png" />
          <File url="attachment://score.txt" />
          <ActionRow>
            <Button
              onClick={async (event) => {
                setRound(2);
                await event.flush();
                await gate.promise;
                setRound(3);
              }}
            >
              次へ
            </Button>
          </ActionRow>
        </Message>
      );
    });
    const { screen, user, settle } = await renderView(Board, {}, { dev: true });
    const logo = () => screen.files().find((file) => file.name === "logo.png");
    const initialLogo = logo();

    await user.click("次へ");
    gate.resolve();
    await settle();
    const score = screen.files().find((file) => file.name === "score.txt");

    expect({
      sameLogo: logo() === initialLogo,
      names: screen.files().map((file) => file.name),
      score: score === undefined ? undefined : await (await fileBlob(score.data)).text(),
      // 最初の描画と type 7 の応答は HTTP を通らず、webhook での編集では使い回すので、一度もアップロードしない
      rendered,
    }).toStrictEqual({
      sameLogo: true,
      names: ["logo.png", "score.txt"],
      score: "round 3",
      rendered: 0,
    });
  });

  test("本人にだけ見えるメッセージを ephemerals で確かめられる", async () => {
    const { screen, user } = await renderView(Counter, { label: "回数" });

    await user.click("+1", { as: OTHER_USER });

    expect({ ephemerals: screen.ephemerals(), texts: screen.texts() }).toStrictEqual({
      ephemerals: ["このメッセージを操作できるのは、コマンドを実行した人だけです。"],
      texts: ["回数: 0"],
    });
  });

  test("modal を開いて送信できる", async () => {
    const Rename = defineModal<Record<string, never>, { name: string }>("rename", (_, fields) => (
      <Modal title="名前を変更">
        <TextInputField field={fields.name} label="新しい名前" />
      </Modal>
    ));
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
    const { screen, user } = await renderView(Item, {});

    await user.click("編集");
    const modal = screen.debug();
    await user.submitModal({ name: "みかん" });

    expect({ modal, texts: screen.texts(), opened: screen.modal }).toStrictEqual({
      modal:
        "りんご\n[ActionRow]\n  [Button secondary] 編集\n\n[Modal] 名前を変更\n  新しい名前: [name]",
      texts: ["みかん"],
      opened: undefined,
    });
  });

  test("最初の描画でも、useInteraction でコマンドを実行したユーザーが取れる", async () => {
    const Greeting = defineView("greeting", () => {
      const { user } = useInteraction();
      return <TextDisplay>こんにちは、{user?.username ?? "だれか"}</TextDisplay>;
    });

    const [byInvoker, byOther, notCommand] = await Promise.all([
      renderView(Greeting, {}),
      renderView(Greeting, {}, { invoker: OTHER_USER }),
      renderView(Greeting, {}, { invoker: null }),
    ]);

    expect([byInvoker, byOther, notCommand].map(({ screen }) => screen.texts())).toStrictEqual([
      ["こんにちは、tester"],
      ["こんにちは、other"],
      ["こんにちは、だれか"],
    ]);
  });
});

describe("renderCommand", () => {
  const Greeting = defineView("greeting", (props: { name: string }) => {
    const [count, setCount] = useState(0);
    return (
      <>
        <TextDisplay>
          {props.name}: {count}
        </TextDisplay>
        <ActionRow>
          <Button onClick={() => setCount((c) => c + 1)}>+1</Button>
        </ActionRow>
      </>
    );
  });
  const NameModal = defineModal<{ prefix: string }, { name: string }>("name", (_, fields) => (
    <Modal title="名前">
      <TextInputField field={fields.name} label="名前" />
    </Modal>
  ));
  const commands = {
    greet: (_: unknown, { reply, options }: CommandContext) =>
      reply(Greeting, { name: options.string("name") ?? "名無し" }),
    slow: async (_: unknown, { reply }: CommandContext) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return reply(Greeting, { name: "遅い" });
    },
    ask: defineCommand({
      modal: NameModal,
      handle: (_, { openModal }) => openModal({ prefix: "さん" }),
      onSubmit: (values, props, { reply }) =>
        reply(Greeting, { name: `${values.name}${props.prefix}` }),
    }),
  };

  test("コマンドの返信を画面として調べ、その部品を操作できる", async () => {
    const { screen, user, response } = await renderCommand("greet", {
      views: [Greeting],
      commands,
      options: [{ name: "name", type: 3, value: "太郎" }],
    });

    await user.click("+1");

    expect({ type: response.type, texts: screen.texts() }).toStrictEqual({
      type: 4,
      texts: ["太郎: 1"],
    });
  });

  test("defer した返信は、webhook での編集で画面に反映される", async () => {
    const { screen, response } = await renderCommand("slow", {
      views: [Greeting],
      commands,
      deferAfterMs: 10,
    });

    const before = screen.texts();
    const text = await screen.findByText("遅い: 0");

    expect({ type: response.type, before, text }).toStrictEqual({
      type: 5,
      before: [],
      text: "遅い: 0",
    });
  });

  test("defineCommand の modal を開いて送信し、返信を画面に表示する", async () => {
    const { screen, user } = await renderCommand("ask", { views: [Greeting], commands });

    const title = screen.modal?.title;
    await user.submitModal({ name: "花子" });

    expect({ title, texts: screen.texts(), modal: screen.modal }).toStrictEqual({
      title: "名前",
      texts: ["花子さん: 0"],
      modal: undefined,
    });
  });

  test("値が undefined のプロパティを持つ props で開いた modal でも、送信が期限切れにならない", async () => {
    const SuffixModal = defineModal<{ prefix: string; suffix?: string }, { name: string }>(
      "suffix",
      (_, fields) => (
        <Modal title="名前">
          <TextInputField field={fields.name} label="名前" />
        </Modal>
      ),
    );
    const { screen, user } = await renderCommand("ask", {
      views: [Greeting],
      commands: {
        ask: defineCommand({
          modal: SuffixModal,
          handle: (_, { openModal }) => openModal({ prefix: "大", suffix: undefined }),
          onSubmit: (values, props, { reply }) =>
            reply(Greeting, { name: `${props.prefix}${values.name}${props.suffix ?? "なし"}` }),
        }),
      },
    });

    await user.submitModal({ name: "花子" });

    expect({ texts: screen.texts(), ephemerals: screen.ephemerals() }).toStrictEqual({
      texts: ["大花子なし: 0"],
      ephemerals: [],
    });
  });

  test("処理されないコマンドは例外にする", async () => {
    await expect(renderCommand("unknown", { views: [Greeting], commands })).rejects.toThrowError(
      "コマンド「unknown」は処理されませんでした",
    );
  });
});
