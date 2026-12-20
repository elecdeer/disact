import type { APIAttachment } from "discord-api-types/v10";
import {
  type AutoSelectFieldHostProps,
  ChannelSelectFieldHost,
  type ChannelSelectFieldHostProps,
  CheckboxFieldHost,
  type CheckboxFieldHostProps,
  CheckboxGroupFieldHost,
  type CheckboxGroupFieldHostProps,
  ColorPickerFieldHost,
  type ColorPickerFieldHostProps,
  FileUploadFieldHost,
  type FileUploadFieldHostProps,
  MentionableSelectFieldHost,
  type MentionableSelectFieldHostProps,
  RadioGroupFieldHost,
  type RadioGroupFieldHostProps,
  RoleSelectFieldHost,
  StringSelectFieldHost,
  type StringSelectFieldHostProps,
  TextInputFieldHost,
  type TextInputFieldHostProps,
  UserSelectFieldHost,
} from "../core/components/modal.ts";
import { createElement, type DisactElement, type FunctionComponent } from "../core/element.ts";
import type {
  SelectedChannel,
  SelectedMentionable,
  SelectedRole,
  SelectedUser,
} from "../core/event.ts";

declare const fieldValue: unique symbol;

/**
 * modal の入力欄の参照。defineModal の描画関数の第 2 引数から `fields.comment` のように取り出し、
 * 入力欄の field に渡す。
 *
 * T は、この欄に置いた入力欄が返してよい値の型。値を受け取る側の型なので T について反変で、
 * `FieldRef<string>` を受け取る部品には、値の型が `string | undefined` の欄も渡せる。
 */
export interface FieldRef<in T> {
  /** 入力欄の custom_id。submit された値のキーになる */
  readonly name: string;
  /** T の変性を決めるための、型だけの印。実行時には無い */
  readonly [fieldValue]?: (value: T) => void;
}

/**
 * 値の型 V の、キーごとの入力欄の参照。
 * 複数の欄をまとめた部品は `FieldRefs<{ start: string; end: string | undefined }>` を受け取り、
 * modal の fields をそのまま渡してもらう。
 */
export type FieldRefs<V> = { readonly [K in keyof V & string]-?: FieldRef<V[K]> };

/**
 * 入力欄の参照を作る。V のキーは実行時に分からないため、読まれたキーの参照をその場で作る Proxy にする。
 * `Object.keys` や spread では参照を列挙できない。
 */
export const createFieldRefs = <V>(): FieldRefs<V> => {
  // 参照はキーごとに 1 度だけ作り、同じキーには同じ参照を返す
  const cache: Record<string, FieldRef<never>> = {};
  const refs = new Proxy(cache, {
    get: (target, key) => {
      // then を返すと thenable と誤認され、toJSON を返すと JSON.stringify の結果が変わるため、読ませない
      if (typeof key !== "string" || key === "then" || key === "toJSON") return undefined;
      const cached = target[key];
      if (cached !== undefined) return cached;
      const ref: FieldRef<never> = { name: key };
      target[key] = ref;
      return ref;
    },
  });
  // 以下の型アサーションは、Proxy がどの文字列のキーにも、そのキーを name にした参照を返すことに基づく。
  // FieldRef<never> は値の型を問わない参照（反変なのでどの FieldRef<T> にも代入できる）
  return refs as FieldRefs<V>;
};

/** 値の型が undefined を含むなら required: false を求め、含まないなら false を禁じる */
type RequiredFor<T> = undefined extends T
  ? { readonly required: false }
  : { readonly required?: true };

/** 値が配列の入力欄の required。未選択は空の配列になるので、値の型によらず選べる */
interface OptionalRequired {
  /** 省略時は true */
  readonly required?: boolean;
}

/** host の props から name と required を除き、field と型付きの required に差し替える */
type InputProps<HostProps, T, Extra = unknown> = Omit<HostProps, "name" | "required"> & {
  /** 入力欄の参照。defineModal の描画関数の第 2 引数から取り出す */
  readonly field: FieldRef<T>;
} & Extra;

export type TextInputFieldProps<T extends string | undefined> = InputProps<
  TextInputFieldHostProps,
  T,
  RequiredFor<T>
>;
export type StringSelectFieldProps<T extends readonly string[]> = InputProps<
  StringSelectFieldHostProps,
  T,
  OptionalRequired
>;
export type UserSelectFieldProps<T extends readonly SelectedUser[]> = InputProps<
  AutoSelectFieldHostProps,
  T,
  OptionalRequired
>;
export type RoleSelectFieldProps<T extends readonly SelectedRole[]> = InputProps<
  AutoSelectFieldHostProps,
  T,
  OptionalRequired
>;
export type MentionableSelectFieldProps<T extends readonly SelectedMentionable[]> = InputProps<
  MentionableSelectFieldHostProps,
  T,
  OptionalRequired
>;
export type ChannelSelectFieldProps<T extends readonly SelectedChannel[]> = InputProps<
  ChannelSelectFieldHostProps,
  T,
  OptionalRequired
>;
export type FileUploadFieldProps<T extends readonly APIAttachment[]> = InputProps<
  FileUploadFieldHostProps,
  T,
  OptionalRequired
>;
export type RadioGroupFieldProps<T extends string | undefined> = InputProps<
  RadioGroupFieldHostProps,
  T,
  RequiredFor<T>
>;
export type CheckboxGroupFieldProps<T extends readonly string[]> = InputProps<
  CheckboxGroupFieldHostProps,
  T,
  OptionalRequired
>;
export type CheckboxFieldProps<T extends boolean> = InputProps<CheckboxFieldHostProps, T>;
export type ColorPickerFieldProps<T extends number | undefined> = InputProps<
  ColorPickerFieldHostProps,
  T,
  RequiredFor<T>
>;

/**
 * field を name に置き換えて host 要素を作る。
 */
const toHost = (
  host: FunctionComponent<never>,
  props: { readonly field: FieldRef<never> },
): DisactElement => {
  const { field, ...rest } = props;
  return createElement(host, { ...rest, name: field.name }, null);
};

/**
 * 1 行または複数行のテキスト入力欄。値は文字列で、空なら undefined になる。
 * 値の型が undefined を含む欄では `required={false}` が必要。
 */
export const TextInputField = <T extends string | undefined>(
  props: TextInputFieldProps<T>,
): DisactElement => toHost(TextInputFieldHost, props);

/**
 * 選択肢から選ぶ入力欄。値は選んだ Option の value の配列。
 */
export const StringSelectField = <T extends readonly string[]>(
  props: StringSelectFieldProps<T>,
): DisactElement => toHost(StringSelectFieldHost, props);

/**
 * ユーザーを選ぶ入力欄。値は解決済みのユーザーの配列。
 */
export const UserSelectField = <T extends readonly SelectedUser[]>(
  props: UserSelectFieldProps<T>,
): DisactElement => toHost(UserSelectFieldHost, props);

/**
 * ロールを選ぶ入力欄。値は解決済みのロールの配列。
 */
export const RoleSelectField = <T extends readonly SelectedRole[]>(
  props: RoleSelectFieldProps<T>,
): DisactElement => toHost(RoleSelectFieldHost, props);

/**
 * ユーザーかロールを選ぶ入力欄。値は解決済みのユーザーとロールの配列。
 */
export const MentionableSelectField = <T extends readonly SelectedMentionable[]>(
  props: MentionableSelectFieldProps<T>,
): DisactElement => toHost(MentionableSelectFieldHost, props);

/**
 * チャンネルを選ぶ入力欄。値は解決済みのチャンネルの配列。
 */
export const ChannelSelectField = <T extends readonly SelectedChannel[]>(
  props: ChannelSelectFieldProps<T>,
): DisactElement => toHost(ChannelSelectFieldHost, props);

/**
 * ファイルのアップロード欄。値は添付ファイルの配列。
 */
export const FileUploadField = <T extends readonly APIAttachment[]>(
  props: FileUploadFieldProps<T>,
): DisactElement => toHost(FileUploadFieldHost, props);

/**
 * 選択肢から 1 つ選ぶラジオボタン。値は選んだ Option の value で、未選択なら undefined になる。
 * 値の型が undefined を含む欄では `required={false}` が必要。
 */
export const RadioGroupField = <T extends string | undefined>(
  props: RadioGroupFieldProps<T>,
): DisactElement => toHost(RadioGroupFieldHost, props);

/**
 * 選択肢から複数選ぶチェックボックス。値は選んだ Option の value の配列。
 */
export const CheckboxGroupField = <T extends readonly string[]>(
  props: CheckboxGroupFieldProps<T>,
): DisactElement => toHost(CheckboxGroupFieldHost, props);

/**
 * はい・いいえで答えるチェックボックス。値は真偽値。
 */
export const CheckboxField = <T extends boolean>(props: CheckboxFieldProps<T>): DisactElement =>
  toHost(CheckboxFieldHost, props);

/**
 * 色を選ぶ入力欄。値は RGB の整数（0x000000〜0xFFFFFF）で、未選択なら undefined になる。
 * 値の型が undefined を含む欄では `required={false}` が必要。
 */
export const ColorPickerField = <T extends number | undefined>(
  props: ColorPickerFieldProps<T>,
): DisactElement => toHost(ColorPickerFieldHost, props);
