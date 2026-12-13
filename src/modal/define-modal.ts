import type { DisactNode } from "../core/element.ts";
import type { RequireJson } from "../core/json.ts";
import { createFieldRefs, type FieldRefs } from "./fields.ts";
import type { StandardSchemaV1 } from "./standard-schema.ts";

export interface ModalOptions<V> {
  /** submit された値を検証するスキーマ（Standard Schema に対応したもの） */
  readonly schema?: StandardSchemaV1<unknown, V>;
}

/** modal の定義 */
export interface ModalDefinition<P extends object, V> {
  readonly name: string;
  readonly render: (props: P, fields: FieldRefs<V>) => DisactNode | Promise<DisactNode>;
  readonly schema: StandardSchemaV1<unknown, V> | undefined;
}

/**
 * modal を定義する。中身は `<Modal>` をルートにした JSX で書く。
 * P は open で渡す props（JSON として保存できる値）、V は submit された値の型。
 * 描画関数の第 2 引数は、V のキーごとの入力欄の参照で、入力欄の field に渡す。
 *
 * @example
 * const Rename = defineModal<{ itemId: string }, { name: string }>("rename", (_, fields) => (
 *   <Modal title="名前を変更">
 *     <TextInputField field={fields.name} label="新しい名前" />
 *   </Modal>
 * ));
 */
export const defineModal = <P extends object, V>(
  name: string,
  render: (props: P, fields: FieldRefs<V>) => DisactNode | Promise<DisactNode>,
  options: ModalOptions<V> = {},
  ..._json: RequireJson<
    P,
    "modal の props は JSON として保存できる値（文字列・数値・真偽値・null・配列・オブジェクト）にしてください"
  >
): ModalDefinition<P, V> => ({ name, render, schema: options.schema });

/**
 * modal の中身を描画する。入力欄の参照を作って描画関数に渡す。
 */
export const renderModal = <P extends object, V>(
  modal: ModalDefinition<P, V>,
  props: P,
): DisactNode | Promise<DisactNode> => modal.render(props, createFieldRefs<V>());
