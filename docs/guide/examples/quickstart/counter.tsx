import { ActionRow, Button, defineView, TextDisplay, useState } from "disact";

export const Counter = defineView("counter", (props: { initial: number }) => {
  const [count, setCount] = useState(props.initial);
  return (
    <>
      <TextDisplay>現在の値: {count}</TextDisplay>
      <ActionRow>
        <Button style="primary" onClick={() => setCount((c) => c + 1)}>
          +1
        </Button>
      </ActionRow>
    </>
  );
});
