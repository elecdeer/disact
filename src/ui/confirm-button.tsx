import { Button, type ButtonStyleName } from "../core/components/interactive.ts";
import type { HandlerResult } from "../core/components/types.ts";
import type { DisactNode } from "../core/element.ts";
import type { ComponentEvent } from "../core/event.ts";
import { useState } from "../core/hooks.ts";

export interface ConfirmButtonProps {
  /** 確認後に実行する処理 */
  readonly onConfirm: (event: ComponentEvent) => HandlerResult;
  /** 最初に表示するボタンのラベル */
  readonly children: string;
  /** 確認するボタンのラベル。省略時は「本当に実行する」 */
  readonly confirmLabel?: string;
  /** 取り消すボタンのラベル。省略時は「やめる」 */
  readonly cancelLabel?: string;
  /** 最初に表示するボタンのスタイル。省略時は "danger" */
  readonly style?: ButtonStyleName;
  readonly disabled?: boolean;
}

/**
 * 1 回目の押下で確認のボタンに切り替わり、確認されたら onConfirm を実行するボタン。
 * 確認中はボタンを 2 つ描画するので、置く ActionRow の空きに注意する。
 */
export const ConfirmButton = (props: ConfirmButtonProps): DisactNode => {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <Button
        style={props.style ?? "danger"}
        disabled={props.disabled}
        onClick={() => setConfirming(true)}
      >
        {props.children}
      </Button>
    );
  }
  return (
    <>
      <Button
        style="danger"
        onClick={async (event) => {
          setConfirming(false);
          await props.onConfirm(event);
        }}
      >
        {props.confirmLabel ?? "本当に実行する"}
      </Button>
      <Button onClick={() => setConfirming(false)}>{props.cancelLabel ?? "やめる"}</Button>
    </>
  );
};
