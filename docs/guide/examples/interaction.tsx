import {
  ActionRow,
  Button,
  defineView,
  Option,
  StringSelect,
  TextDisplay,
  UserSelect,
  useInteraction,
  useState,
} from "disact";

/** 誰でも操作できる投票 */
export const Poll = defineView(
  { name: "poll", access: "anyone" },
  (props: { question: string }) => {
    const [voters, setVoters] = useState<string[]>([]);
    return (
      <>
        <TextDisplay>
          {props.question}（{voters.length} 票）
        </TextDisplay>
        <ActionRow>
          <Button
            style="primary"
            onClick={(e) => {
              // e.user は操作したユーザー
              if (!voters.includes(e.user.id)) setVoters([...voters, e.user.id]);
            }}
          >
            投票する
          </Button>
        </ActionRow>
      </>
    );
  },
);

/** ADMIN_ROLE_ID のロールを持つメンバーだけが操作できる。文字列を返すと、それを拒否のメッセージにする */
const ADMIN_ROLE_ID = "200000000000000001";

export const AdminPanel = defineView(
  {
    name: "admin-panel",
    access: (e) => e.member?.roles.includes(ADMIN_ROLE_ID) === true || "管理者だけが操作できます。",
  },
  () => {
    const [locked, setLocked] = useState(false);
    return (
      <>
        <TextDisplay>{locked ? "🔒 ロック中" : "🔓 解除中"}</TextDisplay>
        <ActionRow>
          <Button onClick={() => setLocked(!locked)}>{locked ? "解除する" : "ロックする"}</Button>
        </ActionRow>
      </>
    );
  },
);

const COLORS = [
  { value: "red", label: "赤" },
  { value: "green", label: "緑" },
  { value: "blue", label: "青" },
];

/** 選んだ値を state に持ち、value に渡す */
export const ColorPicker = defineView("color-picker", () => {
  const [color, setColor] = useState<string | null>(null);
  return (
    <>
      <TextDisplay>選択中: {COLORS.find((c) => c.value === color)?.label ?? "なし"}</TextDisplay>
      <ActionRow>
        <StringSelect
          placeholder="色を選ぶ"
          value={color === null ? [] : [color]}
          onSelect={([value]) => setColor(value ?? null)}
        >
          {COLORS.map((c) => (
            <Option key={c.value} value={c.value}>
              {c.label}
            </Option>
          ))}
        </StringSelect>
      </ActionRow>
    </>
  );
});

/** UserSelect の onSelect には、解決済みのユーザーの情報が渡される */
export const Assignee = defineView("assignee", () => {
  const [assignee, setAssignee] = useState<{ id: string; name: string } | null>(null);
  const { locale } = useInteraction();
  return (
    <>
      <TextDisplay>
        担当: {assignee?.name ?? "未定"}（言語: {locale ?? "不明"}）
      </TextDisplay>
      <ActionRow>
        <UserSelect
          placeholder="担当者を選ぶ"
          value={assignee === null ? [] : [assignee.id]}
          onSelect={([selected]) =>
            setAssignee(
              selected === undefined
                ? null
                : {
                    id: selected.user.id,
                    name: selected.user.global_name ?? selected.user.username,
                  },
            )
          }
        />
      </ActionRow>
    </>
  );
});
