import {
  ActionRow,
  Button,
  ConfirmButton,
  Container,
  createDisact,
  createInteractionHandler,
  defineModal,
  defineView,
  type InteractionHandler,
  Modal,
  mdText,
  PagedSelect,
  Section,
  Separator,
  type StateStore,
  TextDisplay,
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
  ({ current }, { TextInput }) => (
    <Modal title="プロフィールを編集">
      <TextInput name="nickname" label="ニックネーム" defaultValue={current} maxLength={32} />
      <TextInput name="bio" label="自己紹介" style="paragraph" required={false} />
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
        <TextDisplay>{mdText`### ${profile.nickname}`}</TextDisplay>
        <TextDisplay>
          {profile.bio === "" ? "（自己紹介はまだありません）" : profile.bio}
        </TextDisplay>
      </Section>
      <Separator />
      <TextDisplay>{mdText`-# disact のサンプル`}</TextDisplay>
    </Container>
  );
});

/**
 * Bot の interaction handler を作る。Workers と Node.js で共通。
 */
export const createBot = (options: {
  readonly publicKey: string;
  readonly store: StateStore;
  /** Discord API の URL。シミュレータを使うときに差し替える */
  readonly apiBaseUrl?: string;
}): InteractionHandler => {
  const rest = options.apiBaseUrl === undefined ? {} : { baseUrl: options.apiBaseUrl };
  const app = createDisact({
    views: [Counter, PrefecturePicker, Profile],
    store: options.store,
    rest,
    onError: (error) => console.error(error),
  });
  return createInteractionHandler(app, {
    publicKey: options.publicKey,
    rest,
    onError: (error) => console.error(error),
    commands: {
      counter: (_, { reply }) => reply(Counter, { label: "カウンター" }),
      prefecture: (_, { reply }) => reply(PrefecturePicker, {}),
      profile: (_, { reply }) => reply(Profile, {}, { ephemeral: true }),
    },
  });
};
