import type { APIAttachment } from "discord-api-types/v10";
import {
  type AutoSelectFieldProps,
  ChannelSelectField,
  type ChannelSelectFieldProps,
  CheckboxField,
  type CheckboxFieldProps,
  CheckboxGroupField,
  type CheckboxGroupFieldProps,
  FileUploadField,
  type FileUploadFieldProps,
  MentionableSelectField,
  type MentionableSelectFieldProps,
  RadioGroupField,
  type RadioGroupFieldProps,
  RoleSelectField,
  StringSelectField,
  type StringSelectFieldProps,
  TextInputField,
  type TextInputFieldProps,
  UserSelectField,
} from "../core/components/modal.ts";
import { createElement, type DisactElement, type DisactNode } from "../core/element.ts";
import type {
  SelectedChannel,
  SelectedMentionable,
  SelectedRole,
  SelectedUser,
} from "../core/event.ts";
import type { RequireJson } from "../core/json.ts";
import type { StandardSchemaV1 } from "./standard-schema.ts";

/** V のうち、値の型が T に代入できるキー */
type KeysMatching<V, T> = Extract<
  { [K in keyof V]-?: V[K] extends T ? K : never }[keyof V],
  string
>;

/** 値が undefined を取らないなら必須（required を false にできない）、取るなら required: false を求める */
type RequiredFor<T> = undefined extends T
  ? { readonly required: false }
  : { readonly required?: true };

/** props の型から name と required を除き、型付きのものに差し替える */
type Field<Props, K extends string, Extra = unknown> = Omit<Props, "name" | "required"> & {
  readonly name: K;
} & Extra;

/**
 * Values のキーに結びついた入力欄のコンポーネント。
 * name は Values のキーに、値の型と required は Values の型に合わせて制約される。
 */
export interface ModalFields<V> {
  readonly TextInput: <K extends KeysMatching<V, string | undefined>>(
    props: Field<TextInputFieldProps, K, RequiredFor<V[K]>>,
  ) => DisactElement;
  readonly StringSelect: <K extends KeysMatching<V, readonly string[]>>(
    props: Field<StringSelectFieldProps, K, { readonly required?: boolean }>,
  ) => DisactElement;
  readonly UserSelect: <K extends KeysMatching<V, readonly SelectedUser[]>>(
    props: Field<AutoSelectFieldProps, K, { readonly required?: boolean }>,
  ) => DisactElement;
  readonly RoleSelect: <K extends KeysMatching<V, readonly SelectedRole[]>>(
    props: Field<AutoSelectFieldProps, K, { readonly required?: boolean }>,
  ) => DisactElement;
  readonly MentionableSelect: <K extends KeysMatching<V, readonly SelectedMentionable[]>>(
    props: Field<MentionableSelectFieldProps, K, { readonly required?: boolean }>,
  ) => DisactElement;
  readonly ChannelSelect: <K extends KeysMatching<V, readonly SelectedChannel[]>>(
    props: Field<ChannelSelectFieldProps, K, { readonly required?: boolean }>,
  ) => DisactElement;
  readonly FileUpload: <K extends KeysMatching<V, readonly APIAttachment[]>>(
    props: Field<FileUploadFieldProps, K, { readonly required?: boolean }>,
  ) => DisactElement;
  readonly RadioGroup: <K extends KeysMatching<V, string | undefined>>(
    props: Field<RadioGroupFieldProps, K, RequiredFor<V[K]>>,
  ) => DisactElement;
  readonly CheckboxGroup: <K extends KeysMatching<V, readonly string[]>>(
    props: Field<CheckboxGroupFieldProps, K, { readonly required?: boolean }>,
  ) => DisactElement;
  readonly Checkbox: <K extends KeysMatching<V, boolean>>(
    props: Field<CheckboxFieldProps, K>,
  ) => DisactElement;
}

/**
 * Values に結びついた入力欄のコンポーネントを返す。
 * 描画関数の第 2 引数のほか、モジュールの先頭で作っておいて使うこともできる。
 * 中身は Values によらず共通の host 要素を作るだけで、型だけを Values に合わせて絞り込む。
 */
export const fieldsFor = <V>(): ModalFields<V> => ({
  TextInput: (props) => createElement(TextInputField, props, null),
  StringSelect: (props) => createElement(StringSelectField, props, null),
  UserSelect: (props) => createElement(UserSelectField, props, null),
  RoleSelect: (props) => createElement(RoleSelectField, props, null),
  MentionableSelect: (props) => createElement(MentionableSelectField, props, null),
  ChannelSelect: (props) => createElement(ChannelSelectField, props, null),
  FileUpload: (props) => createElement(FileUploadField, props, null),
  RadioGroup: (props) => createElement(RadioGroupField, props, null),
  CheckboxGroup: (props) => createElement(CheckboxGroupField, props, null),
  Checkbox: (props) => createElement(CheckboxField, props, null),
});

export interface ModalOptions<V> {
  /** submit された値を検証するスキーマ（Standard Schema に対応したもの） */
  readonly schema?: StandardSchemaV1<unknown, V>;
}

/** modal の定義 */
export interface ModalDefinition<P extends object, V> {
  readonly name: string;
  readonly render: (props: P, fields: ModalFields<V>) => DisactNode | Promise<DisactNode>;
  readonly schema: StandardSchemaV1<unknown, V> | undefined;
}

/**
 * modal を定義する。中身は `<Modal>` をルートにした JSX で書く。
 * P は open で渡す props（JSON として保存できる値）、V は submit された値の型。
 *
 * @example
 * const Rename = defineModal<{ itemId: string }, { name: string }>("rename", (_, { TextInput }) => (
 *   <Modal title="名前を変更">
 *     <TextInput name="name" label="新しい名前" />
 *   </Modal>
 * ));
 */
export const defineModal = <P extends object, V>(
  name: string,
  render: (props: P, fields: ModalFields<V>) => DisactNode | Promise<DisactNode>,
  options: ModalOptions<V> = {},
  ..._json: RequireJson<
    P,
    "modal の props は JSON として保存できる値（文字列・数値・真偽値・null・配列・オブジェクト）にしてください"
  >
): ModalDefinition<P, V> => ({ name, render, schema: options.schema });
