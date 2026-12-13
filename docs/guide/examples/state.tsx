import {
  ActionRow,
  Button,
  createContext,
  defineView,
  TextDisplay,
  useContext,
  useInteraction,
  useMemo,
  useState,
} from "disact";

/** state は interaction をまたいで保存される */
export const Stepper = defineView("stepper", (props: { step: number }) => {
  // 初期値は props から決まる値にする
  const [value, setValue] = useState(0);
  const label = useMemo(() => `${value} 回目`, [value]);
  return (
    <>
      <TextDisplay>{label}</TextDisplay>
      <ActionRow>
        <Button onClick={() => setValue((v) => v + props.step)}>進む</Button>
      </ActionRow>
    </>
  );
});

/** 操作したユーザーに依存する値は、初期値にせず描画するときに補う */
export const Greeting = defineView("greeting", () => {
  const { user } = useInteraction();
  // useState(user?.username) と書くと、別のユーザーが操作したときに初期値が変わり、保存しなかった state が変わってしまう
  const [name, setName] = useState<string | null>(null);
  return (
    <>
      <TextDisplay>こんにちは、{name ?? user?.username ?? "名無し"} さん</TextDisplay>
      <ActionRow>
        <Button onClick={() => setName("ねこ")}>名前を「ねこ」にする</Button>
      </ActionRow>
    </>
  );
});

/** 大きな state は store に保存する */
export const Notepad = defineView({ name: "notepad", storage: "store" }, () => {
  const [lines, setLines] = useState<string[]>([]);
  return (
    <>
      <TextDisplay>{lines.length === 0 ? "（空）" : lines.join("\n")}</TextDisplay>
      <ActionRow>
        <Button onClick={() => setLines((prev) => [...prev, `${prev.length + 1} 行目のメモ`])}>
          追加
        </Button>
      </ActionRow>
    </>
  );
});

const ThemeContext = createContext<"light" | "dark">("light");

/** Context で子孫のコンポーネントに値を渡す */
const ThemeLabel = () => {
  const theme = useContext(ThemeContext);
  return <TextDisplay>テーマ: {theme}</TextDisplay>;
};

export const Themed = defineView("themed", () => (
  <ThemeContext.Provider value="dark">
    <ThemeLabel />
  </ThemeContext.Provider>
));
