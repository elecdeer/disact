import { ActionRow, Button, defineView, TextDisplay, useState } from "disact";

/**
 * 時間のかかる処理の代わりに、指定した時間だけ待つ。
 */
const runDeploy = (durationMs: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, durationMs));

/** flush で途中経過を先に表示する */
export const Deploy = defineView("deploy", (props: { durationMs: number }) => {
  const [status, setStatus] = useState<"idle" | "running" | "done">("idle");
  return (
    <>
      <TextDisplay>
        {status === "idle" ? "未実行" : status === "running" ? "⏳ デプロイ中…" : "✅ 完了"}
      </TextDisplay>
      <ActionRow>
        <Button
          disabled={status === "running"}
          onClick={async (e) => {
            setStatus("running");
            // ここまでの state で描画して応答する
            await e.flush();
            await runDeploy(props.durationMs);
            // flush の後の更新は、webhook でメッセージを編集して反映する
            setStatus("done");
          }}
        >
          デプロイ
        </Button>
      </ActionRow>
    </>
  );
});

/** flush しない遅い handler。deferAfterMs を過ぎると自動で defer される */
export const SlowCounter = defineView("slow-counter", (props: { durationMs: number }) => {
  const [count, setCount] = useState(0);
  return (
    <>
      <TextDisplay>{count}</TextDisplay>
      <ActionRow>
        <Button
          onClick={async () => {
            await runDeploy(props.durationMs);
            setCount(count + 1);
          }}
        >
          +1
        </Button>
      </ActionRow>
    </>
  );
});
