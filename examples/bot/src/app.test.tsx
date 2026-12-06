import { renderView, TEST_USER } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { Counter, DiceReport, PrefecturePicker, Profile, ServerStatus } from "./app.tsx";

// renderView で view を描画し、表示されている文字やボタンのラベルで部品を探して操作する。
// Discord にも Bot のサーバーにもつながずに、view の振る舞いを確かめられる

const OTHER_USER = { ...TEST_USER, id: "100000000000000002", username: "other" };

describe("Counter", () => {
  test("+1 と -1 で値が変わる", async () => {
    const { screen, user } = await renderView(Counter, { label: "カウンター" });

    await user.click("+1");
    await user.click("+1");
    await user.click("-1");

    expect(screen.getByText(/^現在の値/)).toBe("現在の値: 1");
  });

  test("リセットは確認してから 0 に戻す", async () => {
    const { screen, user } = await renderView(Counter, { label: "カウンター" });
    await user.click("+1");

    await user.click("リセット");
    const confirming = {
      value: screen.getByText(/^現在の値/),
      buttons: [screen.queryButton("本当に実行する")?.label, screen.queryButton("やめる")?.label],
    };
    await user.click("本当に実行する");

    expect({ confirming, after: screen.getByText(/^現在の値/) }).toStrictEqual({
      confirming: { value: "現在の値: 1", buttons: ["本当に実行する", "やめる"] },
      after: "現在の値: 0",
    });
  });

  test("コマンドを実行した人以外が押しても値は変わらず、その人にだけエラーが届く", async () => {
    const { screen, user } = await renderView(Counter, { label: "カウンター" });

    await user.click("+1", { as: OTHER_USER });

    expect({ value: screen.getByText(/^現在の値/), ephemerals: screen.ephemerals() }).toStrictEqual(
      {
        value: "現在の値: 0",
        ephemerals: ["このメッセージを操作できるのは、コマンドを実行した人だけです。"],
      },
    );
  });
});

describe("PrefecturePicker", () => {
  test("▶ で次のページに移り、選んだ都道府県を表示する", async () => {
    const { screen, user } = await renderView(PrefecturePicker, {});

    await user.click("▶");
    const page = screen.getSelect(/^都道府県/);
    await user.select(page, ["沖縄県"]);

    expect({
      placeholder: page.placeholder,
      hasOkinawa: page.options.some((option) => option.label === "沖縄県"),
      selected: screen.getByText(/^選択中/),
    }).toStrictEqual({
      placeholder: "都道府県（2/2）",
      hasOkinawa: true,
      selected: "選択中: 沖縄県",
    });
  });
});

describe("Profile", () => {
  test("編集する前は、操作したユーザーの表示名を出す", async () => {
    const { screen } = await renderView(Profile, {});

    expect(screen.texts()).toStrictEqual([
      `### ${TEST_USER.global_name}`,
      "（自己紹介はまだありません）",
      "-# disact の[サンプル](https://github.com/elecdeer/disact)",
    ]);
  });

  test("modal で入力した内容を表示する", async () => {
    const { screen, user } = await renderView(Profile, {});

    await user.click("編集");
    const title = screen.modal?.title;
    await user.submitModal({ nickname: "ねこ", bio: "よろしく" });

    expect({ title, texts: screen.texts().slice(0, 2), opened: screen.modal }).toStrictEqual({
      title: "プロフィールを編集",
      texts: ["### ねこ", "よろしく"],
      opened: undefined,
    });
  });

  test("ニックネームが空白だけなら受け付けず、表示を変えない", async () => {
    const { screen, user } = await renderView(Profile, {});

    await user.click("編集");
    await user.submitModal({ nickname: "  ", bio: undefined });

    expect({ name: screen.texts()[0], ephemerals: screen.ephemerals() }).toStrictEqual({
      name: `### ${TEST_USER.global_name}`,
      ephemerals: ["ニックネームを入力してください"],
    });
  });
});

describe("ServerStatus", () => {
  // 取得にかかる時間を短くして、テストを速く終わらせる
  const DELAY_MS = 20;

  test("時間のかかる集計は、先に「集計中」で表示し、できしだい差し替える", async () => {
    const { screen } = await renderView(ServerStatus, { delayMs: DELAY_MS });
    const first = screen.texts();

    const stats = await screen.findByText(/^💬 直近 24 時間の発言: \*\*/);

    expect({ first, stats }).toStrictEqual({
      first: [
        "## サーバーの状態",
        "👥 メンバー: **42** 人",
        "💬 直近 24 時間の発言を集計中…",
        "⚠️ 天気を取得できませんでした: 天気の API が応答しませんでした",
      ],
      stats: expect.stringMatching(/^💬 直近 24 時間の発言: \*\*1,234\*\* 件（<t:\d+:R>に集計）$/),
    });
  });

  test("天気の取得に失敗したらエラーと再試行のボタンを出し、再試行すると表示する", async () => {
    const { screen, user, settle } = await renderView(ServerStatus, { delayMs: DELAY_MS });

    await user.click("再試行");
    await settle();

    expect({
      weather: screen.getByText(/^☀️/),
      retry: screen.queryButton("再試行"),
    }).toStrictEqual({ weather: "☀️ 東京: 晴れ 22℃", retry: undefined });
  });
});

describe("DiceReport", () => {
  /**
   * 添付された CSV を読む。
   */
  const readCsv = async (files: readonly { name: string; data: unknown }[]) => {
    const file = files.find((candidate) => candidate.name === "dice.csv");
    if (file === undefined || typeof file.data !== "string") throw new Error("CSV がありません");
    return { name: file.name, lines: file.data.split("\n") };
  };

  test("結果を CSV で添付し、振り直すと添付を差し替える", async () => {
    // dev: true にすると、attachment:// の参照先が files にあるかも確かめる
    const { screen, user } = await renderView(DiceReport, { count: 5 }, { dev: true });
    const first = await readCsv(screen.files());

    await user.click("振り直す");
    const second = await readCsv(screen.files());

    expect({
      name: first.name,
      header: first.lines[0],
      rows: first.lines.length - 1,
      changed: first.lines.join() !== second.lines.join(),
      title: screen.getByText(/^## /),
    }).toStrictEqual({
      name: "dice.csv",
      header: "回,目",
      rows: 5,
      changed: true,
      title: "## 🎲 サイコロを 5 回振りました（2 回目）",
    });
  });

  test("振り直しても、ルールのファイルはアップロードし直さずに使い回す", async () => {
    const { screen, user } = await renderView(DiceReport, { count: 5 }, { dev: true });
    const rules = () => screen.files().find((file) => file.name === "rules.txt");
    const before = rules();

    await user.click("振り直す");

    expect({ exists: before !== undefined, same: rules() === before }).toStrictEqual({
      exists: true,
      same: true,
    });
  });

  test("1〜6 のどの目も出る", async () => {
    const { screen } = await renderView(DiceReport, { count: 60 });
    const { lines } = await readCsv(screen.files());
    const faces = new Set(lines.slice(1).map((line) => line.split(",")[1]));

    expect([...faces].sort()).toStrictEqual(["1", "2", "3", "4", "5", "6"]);
  });
});
