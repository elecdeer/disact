import type { HandlerResult } from "../core/components/types.ts";
import { useContext, useId, useState } from "../core/hooks.ts";
import type { JsonValue } from "../core/json.ts";
import { fieldsFor, type ModalDefinition } from "./define-modal.ts";
import { RuntimeContext } from "../runtime/interaction.ts";
import type { ModalSubmitContext } from "./registry.ts";

export interface UseModalOptions<P extends object, V> {
  /** submit された値を受け取る。値を受け付けない場合は context.reject を呼ぶ */
  readonly onSubmit: (values: V, props: P, context: ModalSubmitContext) => HandlerResult;
}

export interface ModalHandle<P extends object> {
  /**
   * modal を開く。ボタンなどの handler の中で、最初の応答より前（flush する前）に呼ぶ。
   */
  readonly open: (props: P) => void;
}

/**
 * view の中で modal を使う。submit された値は onSubmit で受け取り、view の state を更新できる。
 */
export const useModal = <P extends object, V>(
  modal: ModalDefinition<P, V>,
  options: UseModalOptions<P, V>,
): ModalHandle<P> => {
  const id = useId();
  // open で渡された props は、submit まで view の state として保存する
  const [pending, setPending] = useState<JsonValue | null>(null);
  const registry = useContext(RuntimeContext).modals;

  registry?.entries.set(id, {
    pending,
    // 以下の型アサーションは、保存した props が open(props: P) で渡したもの（defineModal で JSON に限定済み）であることと、
    // values が modal の入力欄（Values のキーに型で結びついたもの）から作られたものであることに基づく
    render: (props) => modal.render(props as P, fieldsFor<V>()),
    submit: async (values, props, context) => {
      let parsed: V;
      if (modal.schema === undefined) {
        parsed = values as V;
      } else {
        const result = await modal.schema["~standard"].validate(values);
        if (result.issues !== undefined) {
          return context.reject(result.issues.map((issue) => issue.message).join("\n"));
        }
        parsed = result.value;
      }
      await options.onSubmit(parsed, props as P, context);
    },
    clear: () => setPending(null),
  });

  return {
    open: (props) => {
      if (registry === undefined) {
        throw new Error("useModal の open は createDisact で処理している view の中でだけ使えます");
      }
      // defineModal の型で、props は JSON として保存できる値に限られている
      setPending(props as JsonValue);
      registry.openRequest = id;
    },
  };
};
