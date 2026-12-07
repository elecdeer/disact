import type {
  APIApplicationCommandInteraction,
  APIApplicationCommandInteractionDataBasicOption,
  APIApplicationCommandInteractionDataOption,
  APIAttachment,
} from "discord-api-types/v10";
import {
  resolveChannels,
  resolveMentionables,
  resolveRoles,
  resolveUsers,
  type SelectedChannel,
  type SelectedMentionable,
  type SelectedRole,
  type SelectedUser,
} from "../core/event.ts";

/**
 * スラッシュコマンドのオプション（引数）を読む。
 * 指定されなかったオプションは undefined を返し、型が違うオプションは例外にする。
 * サブコマンドの中のオプションも、同じ関数で名前を指定して読める。
 */
export interface CommandOptions {
  readonly string: (name: string) => string | undefined;
  readonly integer: (name: string) => number | undefined;
  readonly number: (name: string) => number | undefined;
  readonly boolean: (name: string) => boolean | undefined;
  /** ユーザーと、サーバー内ならメンバーの情報 */
  readonly user: (name: string) => SelectedUser | undefined;
  readonly role: (name: string) => SelectedRole | undefined;
  readonly channel: (name: string) => SelectedChannel | undefined;
  readonly mentionable: (name: string) => SelectedMentionable | undefined;
  readonly attachment: (name: string) => APIAttachment | undefined;
  /** 実行されたサブコマンドの名前。サブコマンドの無いコマンドなら undefined */
  readonly subcommand: () => string | undefined;
  /** 実行されたサブコマンドのグループの名前。グループが無ければ undefined */
  readonly subcommandGroup: () => string | undefined;
}

// discord-api-types の ApplicationCommandOptionType（const enum ではない enum）を import すると
// 全体がバンドルされるので、値を数値で持つ
const OPTION_TYPES = {
  subcommand: 1,
  subcommandGroup: 2,
  string: 3,
  integer: 4,
  boolean: 5,
  user: 6,
  channel: 7,
  role: 8,
  mentionable: 9,
  number: 10,
  attachment: 11,
} as const;

type BasicOptionTypeName = Exclude<keyof typeof OPTION_TYPES, "subcommand" | "subcommandGroup">;

/**
 * サブコマンド（とグループ）を辿って、実行されたサブコマンドの名前とその中のオプションを取り出す。
 */
const flatten = (
  options: readonly APIApplicationCommandInteractionDataOption[],
): {
  readonly group: string | undefined;
  readonly subcommand: string | undefined;
  readonly options: readonly APIApplicationCommandInteractionDataBasicOption[];
} => {
  const [first] = options;
  if (first?.type === OPTION_TYPES.subcommandGroup) {
    const inner = flatten(first.options);
    return { ...inner, group: first.name };
  }
  if (first?.type === OPTION_TYPES.subcommand) {
    return { group: undefined, subcommand: first.name, options: first.options ?? [] };
  }
  // サブコマンドの無いコマンドでは、すべてが値を持つオプション
  return {
    group: undefined,
    subcommand: undefined,
    options: options.filter(
      (option): option is APIApplicationCommandInteractionDataBasicOption =>
        option.type !== OPTION_TYPES.subcommand && option.type !== OPTION_TYPES.subcommandGroup,
    ),
  };
};

/**
 * コマンドの interaction から、オプションを読む関数をまとめたものを作る。
 * スラッシュコマンド以外（ユーザーやメッセージのコンテキストメニュー）ではオプションが無いものとして扱う。
 */
export const createCommandOptions = (
  interaction: APIApplicationCommandInteraction,
): CommandOptions => {
  const data = interaction.data;
  const isChatInput = data.type === 1;
  const flat = flatten(isChatInput ? (data.options ?? []) : []);
  const resolved = isChatInput ? data.resolved : undefined;

  /**
   * 名前のオプションを探す。型が違えば例外にする。
   */
  const find = <T extends BasicOptionTypeName>(
    name: string,
    type: T,
  ):
    | Extract<APIApplicationCommandInteractionDataBasicOption, { type: (typeof OPTION_TYPES)[T] }>
    | undefined => {
    const option = flat.options.find((candidate) => candidate.name === name);
    if (option === undefined) return undefined;
    if (!isOptionOf(option, type)) {
      throw new TypeError(
        `コマンド「${data.name}」のオプション「${name}」は ${type} ではありません（type ${option.type}）`,
      );
    }
    return option;
  };

  /**
   * ID のオプションを、解決済みの情報にする。
   */
  const resolve = <R>(
    name: string,
    type: "user" | "role" | "channel" | "mentionable" | "attachment",
    toResolved: (id: string) => R | undefined,
  ): R | undefined => {
    const option = find(name, type);
    return option === undefined ? undefined : toResolved(option.value);
  };

  return {
    string: (name) => find(name, "string")?.value,
    integer: (name) => toNumber(find(name, "integer")?.value),
    number: (name) => toNumber(find(name, "number")?.value),
    boolean: (name) => find(name, "boolean")?.value,
    user: (name) => resolve(name, "user", (id) => resolveUsers([id], resolved)[0]),
    role: (name) => resolve(name, "role", (id) => resolveRoles([id], resolved)[0]),
    channel: (name) => resolve(name, "channel", (id) => resolveChannels([id], resolved)[0]),
    mentionable: (name) =>
      resolve(name, "mentionable", (id) => resolveMentionables([id], resolved)[0]),
    attachment: (name) => resolve(name, "attachment", (id) => resolved?.attachments?.[id]),
    subcommand: () => flat.subcommand,
    subcommandGroup: () => flat.group,
  };
};

/**
 * オプションが指定した型か判定する。
 */
const isOptionOf = <T extends BasicOptionTypeName>(
  option: APIApplicationCommandInteractionDataBasicOption,
  type: T,
): option is Extract<
  APIApplicationCommandInteractionDataBasicOption,
  { type: (typeof OPTION_TYPES)[T] }
> => option.type === OPTION_TYPES[type];

/**
 * 数値のオプションの値を数値にする。autocomplete の入力途中の値は文字列で届くことがあるため。
 */
const toNumber = (value: string | number | undefined): number | undefined =>
  typeof value === "string" ? Number(value) : value;
