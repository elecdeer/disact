import type {
  APIInteractionDataResolved,
  APIInteractionDataResolvedChannel,
  APIInteractionDataResolvedGuildMember,
  APIInteractionGuildMember,
  APIMessageComponentInteraction,
  APIRole,
  APIUser,
} from "discord-api-types/v10";

/** ボタンやセレクトメニューの handler に渡される情報 */
export interface ComponentEvent {
  readonly interaction: APIMessageComponentInteraction;
  /** 操作したユーザー */
  readonly user: APIUser;
  /** 操作したユーザーのサーバーでのメンバー情報。DM では undefined */
  readonly member: APIInteractionGuildMember | undefined;
  readonly guildId: string | undefined;
  readonly channelId: string;
  /** 操作したユーザーのクライアントの言語 */
  readonly locale: string;
  /**
   * handler の途中で、その時点の state でメッセージを更新する（「処理中…」の表示など）。
   * 最初の 1 回は interaction への応答になり、2 回目以降は webhook での編集になる
   */
  readonly flush: () => Promise<void>;
}

/** UserSelect で選ばれたユーザー */
export interface SelectedUser {
  readonly user: APIUser;
  /** サーバー内で選ばれた場合のメンバー情報 */
  readonly member: APIInteractionDataResolvedGuildMember | undefined;
}

/** MentionableSelect で選ばれたユーザーまたはロール */
export type SelectedMentionable =
  | ({ readonly type: "user" } & SelectedUser)
  | { readonly type: "role"; readonly role: APIRole };

export type SelectedRole = APIRole;
export type SelectedChannel = APIInteractionDataResolvedChannel;

/**
 * interaction から handler に渡す ComponentEvent を作る。
 */
export const createComponentEvent = (
  interaction: APIMessageComponentInteraction,
  flush: () => Promise<void>,
): ComponentEvent => {
  const member = interaction.member;
  const user = member?.user ?? interaction.user;
  if (user === undefined) {
    throw new TypeError("interaction に操作したユーザーの情報がありません");
  }
  return {
    interaction,
    user,
    member,
    guildId: interaction.guild_id,
    channelId: interaction.channel.id,
    locale: interaction.locale,
    flush,
  };
};

/**
 * セレクトメニューで選ばれた値（ID や文字列）を取り出す。
 */
export const selectedValues = (interaction: APIMessageComponentInteraction): readonly string[] =>
  "values" in interaction.data ? interaction.data.values : [];

/**
 * 解決済みの情報を取り出す。
 */
const resolvedOf = (
  interaction: APIMessageComponentInteraction,
): APIInteractionDataResolved | undefined =>
  "resolved" in interaction.data ? interaction.data.resolved : undefined;

/**
 * UserSelect で選ばれたユーザーを、解決済みの情報つきで取り出す。
 */
export const selectedUsers = (interaction: APIMessageComponentInteraction): SelectedUser[] =>
  resolveUsers(selectedValues(interaction), resolvedOf(interaction));

/**
 * RoleSelect で選ばれたロールを取り出す。
 */
export const selectedRoles = (interaction: APIMessageComponentInteraction): SelectedRole[] =>
  resolveRoles(selectedValues(interaction), resolvedOf(interaction));

/**
 * MentionableSelect で選ばれたユーザーとロールを取り出す。
 */
export const selectedMentionables = (
  interaction: APIMessageComponentInteraction,
): SelectedMentionable[] =>
  resolveMentionables(selectedValues(interaction), resolvedOf(interaction));

/**
 * ChannelSelect で選ばれたチャンネルを取り出す。
 */
export const selectedChannels = (interaction: APIMessageComponentInteraction): SelectedChannel[] =>
  resolveChannels(selectedValues(interaction), resolvedOf(interaction));

/**
 * ID の一覧を、解決済みのユーザーの情報にする。解決できない ID は除く。
 */
export const resolveUsers = (
  ids: readonly string[],
  resolved: APIInteractionDataResolved | undefined,
): SelectedUser[] =>
  ids.flatMap((id) => {
    const user = resolved?.users?.[id];
    return user === undefined ? [] : [{ user, member: resolved?.members?.[id] }];
  });

/**
 * ID の一覧を、解決済みのロールにする。解決できない ID は除く。
 */
export const resolveRoles = (
  ids: readonly string[],
  resolved: APIInteractionDataResolved | undefined,
): SelectedRole[] =>
  ids.flatMap((id) => {
    const role = resolved?.roles?.[id];
    return role === undefined ? [] : [role];
  });

/**
 * ID の一覧を、解決済みのユーザーまたはロールにする。解決できない ID は除く。
 */
export const resolveMentionables = (
  ids: readonly string[],
  resolved: APIInteractionDataResolved | undefined,
): SelectedMentionable[] =>
  ids.flatMap((id): SelectedMentionable[] => {
    const user = resolved?.users?.[id];
    if (user !== undefined) return [{ type: "user", user, member: resolved?.members?.[id] }];
    const role = resolved?.roles?.[id];
    return role === undefined ? [] : [{ type: "role", role }];
  });

/**
 * ID の一覧を、解決済みのチャンネルにする。解決できない ID は除く。
 */
export const resolveChannels = (
  ids: readonly string[],
  resolved: APIInteractionDataResolved | undefined,
): SelectedChannel[] =>
  ids.flatMap((id) => {
    const channel = resolved?.channels?.[id];
    return channel === undefined ? [] : [channel];
  });
