import { describe, expect, test, vi } from "vite-plus/test";
import {
  ActionRow,
  Button,
  Option,
  StringSelect,
  TextDisplay,
  UserSelect,
  useInteraction,
  useState,
} from "../index.ts";
import { createComponentInteraction, createTestSession, TEST_USER } from "../testing/index.ts";
import { createDisact } from "./app.ts";
import { decodeCustomId } from "./custom-id.ts";
import { createMemoryStateStore } from "./store.ts";
import { defineView } from "./view.ts";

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
        <Button onClick={() => setCount(0)}>reset</Button>
      </ActionRow>
    </>
  );
});

/**
 * メッセージ内の最初のボタンの custom_id を読み取る。
 */
const firstCustomId = (message: { components: readonly unknown[] }): string => {
  const json = JSON.stringify(message.components);
  const match = /"custom_id":"([^"]+)"/.exec(json);
  if (match?.[1] === undefined) throw new Error("custom_id が見つかりません");
  return match[1];
};

describe("createDisact", () => {
  describe("dispatchComponent", () => {
    test("ボタンの handler で state を更新し、メッセージを描画し直す", async () => {
      const app = createDisact({ views: [Counter] });
      const session = await createTestSession(app, Counter, { label: "回数" });

      await session.click("+1");
      await session.click("+1");
      const afterIncrement = session.texts();
      const { response } = await session.click("reset");

      expect({ afterIncrement, afterReset: session.texts(), type: response?.type }).toStrictEqual({
        afterIncrement: ["回数: 2"],
        afterReset: ["回数: 0"],
        type: 7,
      });
    });

    test("state が小さければ custom_id に埋め込み、store を使わない", async () => {
      const store = createMemoryStateStore();
      const save = vi.spyOn(store, "save");
      const app = createDisact({ views: [Counter], store });
      const session = await createTestSession(app, Counter, { label: "回数" });

      await session.click("+1");

      expect({
        payload: decodeCustomId(firstCustomId(session.message))?.payload,
        saved: save.mock.calls.length,
      }).toStrictEqual({
        payload: {
          kind: "inline",
          snapshot: { props: { label: "回数" }, state: { "0/0": { "0": 1 } } },
        },
        saved: 0,
      });
    });

    test("storage: store の view は、state が小さくても store に保存して引き継ぐ", async () => {
      const Notes = defineView({ name: "notes", storage: "store" }, () => {
        const [notes, setNotes] = useState<string[]>([]);
        return (
          <>
            <TextDisplay>{notes.length === 0 ? "なし" : notes.join(",")}</TextDisplay>
            <ActionRow>
              <Button onClick={() => setNotes((n) => [...n, `メモ${n.length + 1}`])}>追加</Button>
            </ActionRow>
          </>
        );
      });
      const store = createMemoryStateStore();
      const app = createDisact({ views: [Notes], store });
      const session = await createTestSession(app, Notes, {});

      await session.click("追加");
      await session.click("追加");
      const payload = decodeCustomId(firstCustomId(session.message))?.payload;

      expect({
        kind: payload?.kind,
        stored:
          payload?.kind === "ref" ? (await store.load(payload.instanceId))?.snapshot : undefined,
        texts: session.texts(),
      }).toStrictEqual({
        kind: "ref",
        stored: { props: {}, state: { "0/0": { "0": ["メモ1", "メモ2"] } } },
        texts: ["メモ1,メモ2"],
      });
    });

    test("inline の view で props と state が custom_id に収まらなければ、store があってもエラーにする", async () => {
      const Big = defineView("big", (props: { text: string }) => (
        <ActionRow>
          <Button>{props.text.slice(0, 10)}</Button>
        </ActionRow>
      ));
      const app = createDisact({ views: [Big], store: createMemoryStateStore() });

      await expect(app.renderMessage(Big, { text: "x".repeat(300) })).rejects.toThrowError(
        'view「big」の props と state が custom_id に収まりません。props や state を小さくするか、defineView で storage: "store" を指定して store に保存してください',
      );
    });

    test("同時に来た操作のうち、後から保存しようとしたものは競合として扱う", async () => {
      const Wide = defineView({ name: "wide", storage: "store" }, (props: { padding: string }) => {
        const [count, setCount] = useState(0);
        return (
          <ActionRow>
            <Button onClick={() => setCount((c) => c + 1)}>
              {props.padding.length}:{count}
            </Button>
          </ActionRow>
        );
      });
      const app = createDisact({ views: [Wide], store: createMemoryStateStore() });
      const message = await app.renderMessage(Wide, { padding: "x" });
      const interaction = createComponentInteraction({
        customId: firstCustomId(message),
        componentType: 2,
        message,
      });

      const [first, second] = await Promise.all([
        app.dispatchComponent(interaction),
        app.dispatchComponent(interaction),
      ]);

      expect({ first: first?.type, second }).toStrictEqual({
        first: 7,
        second: {
          type: 4,
          data: {
            content: "ほかの操作と重なったため、反映できませんでした。もう一度お試しください。",
            flags: 64,
            allowed_mentions: { parse: [] },
          },
        },
      });
    });

    test("StringSelect で選んだ値を handler に渡し、value で選択状態を表示する", async () => {
      const Picker = defineView("picker", () => {
        const [color, setColor] = useState<string | null>(null);
        return (
          <>
            <TextDisplay>選択: {color ?? "なし"}</TextDisplay>
            <ActionRow>
              <StringSelect
                placeholder="色"
                value={color === null ? [] : [color]}
                onSelect={([value]) => setColor(value ?? null)}
              >
                <Option value="red">赤</Option>
                <Option value="blue">青</Option>
              </StringSelect>
            </ActionRow>
          </>
        );
      });
      const app = createDisact({ views: [Picker] });
      const session = await createTestSession(app, Picker, {});

      await session.select(["blue"]);

      expect({
        texts: session.texts(),
        defaults: JSON.stringify(session.message.components).match(/"value":"\w+","default":true/g),
      }).toStrictEqual({
        texts: ["選択: blue"],
        defaults: ['"value":"blue","default":true'],
      });
    });

    test("UserSelect では解決済みのユーザー情報を handler に渡す", async () => {
      const onSelect = vi.fn();
      const Users = defineView("users", () => (
        <ActionRow>
          <UserSelect onSelect={(users) => onSelect(users.map((u) => u.user.username))} />
        </ActionRow>
      ));
      const app = createDisact({ views: [Users] });
      const session = await createTestSession(app, Users, {});

      await session.dispatch({
        customId: firstCustomId(session.message),
        componentType: 5,
        values: [OTHER_USER.id],
        resolved: { users: { [OTHER_USER.id]: OTHER_USER } },
      });

      expect(onSelect).toHaveBeenCalledWith(["other"]);
    });

    test("async の handler の中で await をまたいで setState しても、まとめて反映する", async () => {
      const render = vi.fn();
      const Loader = defineView("loader", () => {
        const [status, setStatus] = useState("idle");
        const [value, setValue] = useState(0);
        render(status, value);
        return (
          <ActionRow>
            <Button
              onClick={async () => {
                setStatus("loading");
                await Promise.resolve();
                setValue(42);
                setStatus("done");
              }}
            >
              {status}:{value}
            </Button>
          </ActionRow>
        );
      });
      const app = createDisact({ views: [Loader] });
      const session = await createTestSession(app, Loader, {});

      await session.click("idle:0");

      expect(render.mock.calls).toStrictEqual([
        ["idle", 0],
        ["idle", 0],
        ["done", 42],
      ]);
    });

    test("useInteraction で操作したユーザーを読める", async () => {
      const Whoami = defineView({ name: "whoami", access: "anyone" }, () => {
        const { user } = useInteraction();
        return (
          <ActionRow>
            <Button>{user?.username ?? "unknown"}</Button>
          </ActionRow>
        );
      });
      const app = createDisact({ views: [Whoami] });
      const session = await createTestSession(app, Whoami, {}, { invoker: null });

      await session.click("unknown", { user: OTHER_USER });

      expect(JSON.stringify(session.message.components)).toContain('"label":"other"');
    });
  });

  describe("access", () => {
    test("既定ではコマンドを実行した本人以外の操作を拒否する", async () => {
      const app = createDisact({ views: [Counter] });
      const session = await createTestSession(app, Counter, { label: "回数" });

      const { response } = await session.click("+1", { user: OTHER_USER });

      expect({ response, texts: session.texts() }).toStrictEqual({
        response: {
          type: 4,
          data: {
            content: "このメッセージを操作できるのは、コマンドを実行した人だけです。",
            flags: 64,
            allowed_mentions: { parse: [] },
          },
        },
        texts: ["回数: 0"],
      });
    });

    test("コマンドへの応答でないメッセージは誰でも操作できる", async () => {
      const app = createDisact({ views: [Counter] });
      const session = await createTestSession(app, Counter, { label: "回数" }, { invoker: null });

      await session.click("+1", { user: OTHER_USER });

      expect(session.texts()).toStrictEqual(["回数: 1"]);
    });

    test("関数で操作できるユーザーを決められる", async () => {
      const OnlyOther = defineView(
        { name: "only-other", access: (event) => event.user.id === OTHER_USER.id },
        () => (
          <ActionRow>
            <Button>x</Button>
          </ActionRow>
        ),
      );
      const app = createDisact({ views: [OnlyOther] });
      const session = await createTestSession(app, OnlyOther, {});

      const results = [
        (await session.click("x")).response?.type,
        (await session.click("x", { user: OTHER_USER })).response?.type,
      ];

      expect(results).toStrictEqual([4, 7]);
    });

    test("関数が false を返したら、コマンドの実行者に限る文言ではなく権限が無いことを返す", async () => {
      const Locked = defineView({ name: "locked", access: () => false }, () => (
        <ActionRow>
          <Button>x</Button>
        </ActionRow>
      ));
      const app = createDisact({ views: [Locked], messages: { denied: "管理者専用です" } });
      const session = await createTestSession(app, Locked, {});

      const { response } = await session.click("x");

      expect(response?.type === 4 ? response.data?.content : undefined).toBe("管理者専用です");
    });

    test("関数が文字列を返したら、その文字列で拒否する", async () => {
      const Locked = defineView(
        { name: "locked-reason", access: () => "締め切りを過ぎたので投票できません" },
        () => (
          <ActionRow>
            <Button>x</Button>
          </ActionRow>
        ),
      );
      const app = createDisact({ views: [Locked] });
      const session = await createTestSession(app, Locked, {});

      const { response } = await session.click("x");

      expect({
        content: response?.type === 4 ? response.data?.content : undefined,
        texts: session.texts(),
      }).toStrictEqual({ content: "締め切りを過ぎたので投票できません", texts: [] });
    });
  });

  describe("期限切れとエラー", () => {
    test("view のバージョンが違えば期限切れとして扱う", async () => {
      const V1 = defineView({ name: "versioned", version: "1" }, () => (
        <ActionRow>
          <Button>x</Button>
        </ActionRow>
      ));
      const V2 = defineView({ name: "versioned", version: "2" }, () => (
        <ActionRow>
          <Button>x</Button>
        </ActionRow>
      ));
      const message = await createDisact({ views: [V1] }).renderMessage(V1, {});

      const response = await createDisact({ views: [V2] }).dispatchComponent(
        createComponentInteraction({ customId: firstCustomId(message), componentType: 2, message }),
      );

      expect(response).toMatchObject({
        type: 4,
        data: {
          content: "このメッセージの操作は期限切れです。もう一度コマンドを実行してください。",
        },
      });
    });

    test("store に state が無ければ期限切れとして扱う", async () => {
      const Wide = defineView({ name: "wide", storage: "store" }, (props: { padding: string }) => (
        <ActionRow>
          <Button>{props.padding.length}</Button>
        </ActionRow>
      ));
      const message = await createDisact({
        views: [Wide],
        store: createMemoryStateStore(),
      }).renderMessage(Wide, { padding: "x" });

      const response = await createDisact({
        views: [Wide],
        store: createMemoryStateStore(),
      }).dispatchComponent(
        createComponentInteraction({ customId: firstCustomId(message), componentType: 2, message }),
      );

      expect(response?.type).toBe(4);
    });

    test("形式の古い custom_id は期限切れとして返す", async () => {
      const app = createDisact({ views: [Counter] });
      const message = await app.renderMessage(Counter, { label: "x" });

      const response = await app.dispatchComponent(
        createComponentInteraction({
          customId: "d1:counter:0:abc1234:i:W3t9LHt9XQ",
          componentType: 2,
          message,
        }),
      );

      expect(response).toStrictEqual({
        type: 4,
        data: {
          content: "このメッセージの操作は期限切れです。もう一度コマンドを実行してください。",
          flags: 64,
          allowed_mentions: { parse: [] },
        },
      });
    });

    test("disact が作った custom_id でなければ undefined を返す", async () => {
      const app = createDisact({ views: [Counter] });
      const message = await app.renderMessage(Counter, { label: "x" });

      const response = await app.dispatchComponent(
        createComponentInteraction({ customId: "other:button", componentType: 2, message }),
      );

      expect(response).toBeUndefined();
    });

    test("handler で例外が起きたら onError に渡し、state は保存しない", async () => {
      const onError = vi.fn();
      const Broken = defineView("broken", () => {
        const [count, setCount] = useState(0);
        return (
          <ActionRow>
            <Button
              onClick={() => {
                setCount(count + 1);
                throw new Error("boom");
              }}
            >
              {count}
            </Button>
          </ActionRow>
        );
      });
      const app = createDisact({ views: [Broken], onError, messages: { error: "失敗しました" } });
      const session = await createTestSession(app, Broken, {});

      const { response } = await session.click("0");

      expect({
        response: response?.type === 4 ? response.data.content : undefined,
        errors: onError.mock.calls.map(([error]) => String(error)),
        label: JSON.stringify(session.message.components).includes('"label":"0"'),
      }).toStrictEqual({ response: "失敗しました", errors: ["Error: boom"], label: true });
    });
  });

  describe("登録", () => {
    test("view の名前が重複していたらエラーにする", () => {
      expect(() => createDisact({ views: [Counter, Counter] })).toThrowError(
        "view の名前が重複しています: counter",
      );
    });

    test("storage: store の view があるのに store が無ければエラーにする", () => {
      const Stored = defineView({ name: "stored", storage: "store" }, () => (
        <TextDisplay>x</TextDisplay>
      ));

      expect(() => createDisact({ views: [Stored] })).toThrowError(
        'view「stored」は storage: "store" なので、createDisact の store を指定してください',
      );
    });

    test("登録していない view は描画できない", async () => {
      const app = createDisact({ views: [] });

      await expect(app.renderMessage(Counter, { label: "x" })).rejects.toThrowError(
        "createDisact の views に登録されていない view です: counter",
      );
    });
  });
});
