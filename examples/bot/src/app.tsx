import {
  ActionRow,
  Button,
  Collapsible,
  CollapsibleItem,
  ColorPickerField,
  ConfirmButton,
  Container,
  createDisact,
  type Disact,
  defineModal,
  defineView,
  type DisactNode,
  ErrorBoundary,
  File,
  type InteractionHandlerOptions,
  Message,
  Modal,
  mdText,
  MenuGroup,
  MenuItem,
  OverflowMenu,
  PagedSelect,
  Section,
  Separator,
  type StateStore,
  Subtext,
  Suspense,
  TextDisplay,
  TextInputField,
  Thumbnail,
  Timestamp,
  useInteraction,
  useModal,
  useState,
} from "disact";

/** ボタンで数を増やすカウンター */
export const Counter = defineView("counter", (props: { label: string }) => {
  const [count, setCount] = useState(0);
  return (
    <Container accentColor={0x5865f2}>
      <TextDisplay>{mdText`## ${props.label}`}</TextDisplay>
      <TextDisplay>現在の値: {count}</TextDisplay>
      <ActionRow>
        <Button style="primary" onClick={() => setCount((c) => c + 1)}>
          +1
        </Button>
        <Button onClick={() => setCount((c) => c - 1)}>-1</Button>
        <ConfirmButton onConfirm={() => setCount(0)}>リセット</ConfirmButton>
      </ActionRow>
    </Container>
  );
});

const PREFECTURES = [
  "北海道",
  "青森県",
  "岩手県",
  "宮城県",
  "秋田県",
  "山形県",
  "福島県",
  "茨城県",
  "栃木県",
  "群馬県",
  "埼玉県",
  "千葉県",
  "東京都",
  "神奈川県",
  "新潟県",
  "富山県",
  "石川県",
  "福井県",
  "山梨県",
  "長野県",
  "岐阜県",
  "静岡県",
  "愛知県",
  "三重県",
  "滋賀県",
  "京都府",
  "大阪府",
  "兵庫県",
  "奈良県",
  "和歌山県",
  "鳥取県",
  "島根県",
  "岡山県",
  "広島県",
  "山口県",
  "徳島県",
  "香川県",
  "愛媛県",
  "高知県",
  "福岡県",
  "佐賀県",
  "長崎県",
  "熊本県",
  "大分県",
  "宮崎県",
  "鹿児島県",
  "沖縄県",
];

/** 47 件の選択肢をページ送りで選ぶ */
export const PrefecturePicker = defineView("prefecture", () => {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <>
      <TextDisplay>選択中: {selected ?? "なし"}</TextDisplay>
      <PagedSelect
        items={PREFECTURES}
        placeholder="都道府県"
        getValue={(name) => name}
        getLabel={(name) => name}
        value={selected === null ? [] : [selected]}
        onSelect={([name]) => setSelected(name ?? null)}
      />
    </>
  );
});

const EditProfile = defineModal<{ current: string }, { nickname: string; bio: string | undefined }>(
  "edit-profile",
  ({ current }, fields) => (
    <Modal title="プロフィールを編集">
      <TextInputField
        field={fields.nickname}
        label="ニックネーム"
        defaultValue={current}
        maxLength={32}
      />
      <TextInputField field={fields.bio} label="自己紹介" style="paragraph" required={false} />
    </Modal>
  ),
);

/** modal で入力した内容を表示する。自己紹介は長くなりうるので store に保存する */
export const Profile = defineView({ name: "profile", storage: "store" }, () => {
  const { user } = useInteraction();
  // 初期値と同じ state は保存されず、復元時に初期値を計算し直す。
  // 初期値を操作したユーザーに依存させると復元時に変わってしまうので、未編集は null にして表示時に補う
  const [edited, setProfile] = useState<{ nickname: string; bio: string } | null>(null);
  const profile = edited ?? { nickname: user?.global_name ?? user?.username ?? "名無し", bio: "" };
  const edit = useModal(EditProfile, {
    onSubmit: (values, _, { reject }) => {
      if (values.nickname.trim() === "") return reject("ニックネームを入力してください");
      setProfile({ nickname: values.nickname, bio: values.bio ?? "" });
    },
  });
  return (
    <Container>
      <Section
        accessory={<Button onClick={() => edit.open({ current: profile.nickname })}>編集</Button>}
      >
        {/* 書式は小文字のタグでも書ける。中の文字列はエスケープされる */}
        <TextDisplay>
          <h3>{profile.nickname}</h3>
        </TextDisplay>
        <TextDisplay>
          {profile.bio === "" ? "（自己紹介はまだありません）" : profile.bio}
        </TextDisplay>
      </Section>
      <Separator />
      <TextDisplay>
        <Subtext>
          disact の<a href="https://github.com/elecdeer/disact">サンプル</a>
        </Subtext>
      </TextDisplay>
    </Container>
  );
});

/**
 * 指定した時間だけ待つ。外部の API からデータを取得する代わりに使う。
 */
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// 外部の API からデータを取得する代わりの async コンポーネント。
// async コンポーネントは await してから要素を返せば、そのまま描画できる

/** すぐに取得できるデータ */
const MemberCount = async (props: { delayMs: number }): Promise<DisactNode> => {
  await sleep(props.delayMs);
  return (
    <TextDisplay>
      👥 メンバー: <b>42</b> 人
    </TextDisplay>
  );
};

/** 取得に時間がかかるデータ */
const MessageStats = async (props: { delayMs: number }): Promise<DisactNode> => {
  await sleep(props.delayMs);
  return (
    <TextDisplay>
      💬 直近 24 時間の発言: <b>1,234</b> 件（
      <Timestamp date={Date.now()} format="R" />
      に集計）
    </TextDisplay>
  );
};

/** 失敗することがあるデータ。この例では、1 回目の取得は必ず失敗する */
const Weather = async (props: { delayMs: number; attempt: number }): Promise<DisactNode> => {
  await sleep(props.delayMs);
  if (props.attempt === 0) throw new Error("天気の API が応答しませんでした");
  return <TextDisplay>☀️ 東京: 晴れ 22℃</TextDisplay>;
};

/**
 * Suspense と ErrorBoundary の例。delayMs はデータの取得にかかる時間の目安（テストでは短くする）
 */
export const ServerStatus = defineView("status", (props: { delayMs: number }) => {
  const [attempt, setAttempt] = useState(0);
  return (
    <Container accentColor={0x23a55a}>
      <TextDisplay>
        <h2>サーバーの状態</h2>
      </TextDisplay>
      {/* 応答の期限までに取得できれば、fallback は表示せずに最初の応答に含める */}
      <Suspense fallback={<TextDisplay>👥 メンバー数を取得中…</TextDisplay>}>
        <MemberCount delayMs={props.delayMs} />
      </Suspense>
      {/* timeout を過ぎたら fallback で先に応答し、取得できたらメッセージを編集して差し替える */}
      <Suspense
        timeout={props.delayMs / 2}
        fallback={<TextDisplay>💬 直近 24 時間の発言を集計中…</TextDisplay>}
      >
        <MessageStats delayMs={props.delayMs * 4} />
      </Suspense>
      {/* 取得に失敗したら、エラーと再試行のボタンを表示する。再試行で state が変わると描画し直す */}
      <Suspense fallback={<TextDisplay>☀️ 天気を取得中…</TextDisplay>}>
        <ErrorBoundary
          fallback={(error) => (
            <>
              <TextDisplay>
                ⚠️ 天気を取得できませんでした:{" "}
                {error instanceof Error ? error.message : "不明なエラー"}
              </TextDisplay>
              <ActionRow>
                <Button onClick={() => setAttempt((count) => count + 1)}>再試行</Button>
              </ActionRow>
            </>
          )}
          onError={(error) => console.warn(error)}
        >
          <Weather delayMs={props.delayMs} attempt={attempt} />
        </ErrorBoundary>
      </Suspense>
    </Container>
  );
});

/**
 * seed から決まる 1〜6 の目を count 個作る。
 * state から描画を決定的に決めるため Math.random は使わない（同じ state なら同じ結果になる）
 */
const rollDice = (count: number, seed: number): number[] => {
  let value = seed;
  return Array.from({ length: count }, () => {
    // 線形合同法。普通の掛け算は 2^53 を超えて下位のビットが落ちるので、32 ビットの整数の掛け算にする。
    // 法が 2 の累乗の線形合同法は下位のビットの周期が短いので、上位のビットから目を決める
    value = (Math.imul(value, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((value / 0x80000000) * 6) + 1;
  });
};

/** 添付ファイルの例。サイコロを振った結果を CSV にして添付し、振り直すと添付を差し替える */
export const DiceReport = defineView("dice", (props: { count: number }) => {
  const [round, setRound] = useState(1);
  const rolls = rollDice(props.count, round);
  const csv = ["回,目", ...rolls.map((roll, index) => `${index + 1},${roll}`)].join("\n");
  return (
    // files に渡したファイルは、File などから attachment://<ファイル名> で参照する
    <Message
      files={[
        { name: "dice.csv", data: csv, description: `${round} 回目の結果` },
        // 中身が変わらないファイルは reuse で使い回す。同じ名前の添付が元のメッセージにあればアップロードしない。
        // data を関数にすると、アップロードするときにだけ呼ばれる（中に書いた時刻が変わらなければ使い回せている）
        {
          name: "rules.txt",
          data: () =>
            `${props.count} 個のサイコロを振ります。\nアップロード: ${new Date().toISOString()}`,
          description: "ルール",
          reuse: true,
        },
      ]}
    >
      <Container accentColor={0xf0b232}>
        <TextDisplay>
          <h2>
            🎲 サイコロを {props.count} 回振りました（{round} 回目）
          </h2>
        </TextDisplay>
        <TextDisplay>合計: {rolls.reduce((sum, roll) => sum + roll, 0)}</TextDisplay>
        <File url="attachment://dice.csv" />
        <File url="attachment://rules.txt" />
        <ActionRow>
          <Button style="primary" onClick={() => setRound((count) => count + 1)}>
            振り直す
          </Button>
        </ActionRow>
      </Container>
    </Message>
  );
});

const ChooseColor = defineModal<{ current: number }, { color: number }>(
  "choose-color",
  ({ current }, fields) => (
    <Modal title="枠の色">
      <ColorPickerField field={fields.color} label="色" defaultValue={current} />
    </Modal>
  ),
);

/** 開閉できる項目と、追加の操作をまとめたメニュー。メニューから modal で枠の色を選べる */
export const ReleaseNote = defineView("release", () => {
  const [color, setColor] = useState(0x5865f2);
  const [pinned, setPinned] = useState(false);
  const chooseColor = useModal(ChooseColor, { onSubmit: (values) => setColor(values.color) });
  return (
    <Container accentColor={color}>
      <Section
        accessory={<Thumbnail url="https://cdn.discordapp.com/embed/avatars/0.png" size="medium" />}
      >
        <TextDisplay>
          <h2>v3.5 リリース{pinned ? " 📌" : ""}</h2>
        </TextDisplay>
        <TextDisplay>新しいステージと修正をまとめたリリースです</TextDisplay>
      </Section>
      <Collapsible>
        <CollapsibleItem label="新機能" description="2 件" expanded>
          <TextDisplay>
            <ul>
              <li>新しいステージを追加しました</li>
              <li>新しいキャラクターを追加しました</li>
            </ul>
          </TextDisplay>
        </CollapsibleItem>
        <CollapsibleItem label="修正">
          <TextDisplay>起動が遅い問題を修正しました</TextDisplay>
        </CollapsibleItem>
      </Collapsible>
      <ActionRow>
        <Button style="link" url="https://example.com/v3.5">
          詳しく見る
        </Button>
        <OverflowMenu>
          <MenuGroup label="表示">
            <MenuItem onClick={() => setPinned((current) => !current)}>
              {pinned ? "ピン留めを外す" : "ピン留めする"}
            </MenuItem>
            <MenuItem
              description="modal で選びます"
              onClick={() => chooseColor.open({ current: color })}
            >
              枠の色を変える
            </MenuItem>
          </MenuGroup>
          <MenuGroup>
            <MenuItem style="link" url="https://example.com/releases">
              過去のリリース
            </MenuItem>
          </MenuGroup>
        </OverflowMenu>
      </ActionRow>
    </Container>
  );
});

/**
 * Bot の app を作る。Workers と Node.js で共通。
 */
export const createBotApp = (options: {
  readonly store: StateStore;
  /** Discord API の URL。シミュレータを使うときに差し替える */
  readonly apiBaseUrl?: string;
}): Disact =>
  createDisact({
    views: [Counter, PrefecturePicker, Profile, ServerStatus, DiceReport, ReleaseNote],
    store: options.store,
    // webhook での更新も、handler が送る callback も、この設定で Discord API を呼ぶ
    rest: options.apiBaseUrl === undefined ? {} : { baseUrl: options.apiBaseUrl },
    onError: (error) => console.error(error),
  });

/** Bot のスラッシュコマンド。Workers と Node.js で共通 */
export const commands: InteractionHandlerOptions["commands"] = {
  counter: (_, { reply }) => reply(Counter, { label: "カウンター" }),
  prefecture: (_, { reply }) => reply(PrefecturePicker, {}),
  profile: (_, { reply }) => reply(Profile, {}, { ephemeral: true }),
  status: (_, { reply }) => reply(ServerStatus, { delayMs: 1000 }),
  dice: (_, { reply }) => reply(DiceReport, { count: 20 }),
  release: (_, { reply }) => reply(ReleaseNote, {}),
};
