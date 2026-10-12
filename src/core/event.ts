import type {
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
export const selectedValues = (interaction: APIMessageComponentInteraction): readonly string[] => {
  return "values" in interaction.data ? interaction.data.values : [];
};

/**
 * UserSelect で選ばれたユーザーを、解決済みの情報つきで取り出す。
 */
export const selectedUsers = (interaction: APIMessageComponentInteraction): SelectedUser[] => {
  const resolved = "resolved" in interaction.data ? interaction.data.resolved : undefined;
  const users = resolved !== undefined && "users" in resolved ? resolved.users : undefined;
  const members = resolved !== undefined && "members" in resolved ? resolved.members : undefined;
  return selectedValues(interaction).flatMap((id) => {
    const user = users?.[id];
    return user === undefined ? [] : [{ user, member: members?.[id] }];
  });
};

/**
 * RoleSelect で選ばれたロールを取り出す。
 */
export const selectedRoles = (interaction: APIMessageComponentInteraction): SelectedRole[] => {
  const resolved = "resolved" in interaction.data ? interaction.data.resolved : undefined;
  const roles = resolved !== undefined && "roles" in resolved ? resolved.roles : undefined;
  return selectedValues(interaction).flatMap((id) => {
    const role = roles?.[id];
    return role === undefined ? [] : [role];
  });
};

/**
 * MentionableSelect で選ばれたユーザーとロールを取り出す。
 */
export const selectedMentionables = (
  interaction: APIMessageComponentInteraction,
): SelectedMentionable[] => {
  const users = new Map(selectedUsers(interaction).map((selected) => [selected.user.id, selected]));
  const roles = new Map(selectedRoles(interaction).map((role) => [role.id, role]));
  return selectedValues(interaction).flatMap((id): SelectedMentionable[] => {
    const user = users.get(id);
    if (user !== undefined) return [{ type: "user", ...user }];
    const role = roles.get(id);
    return role === undefined ? [] : [{ type: "role", role }];
  });
};

/**
 * ChannelSelect で選ばれたチャンネルを取り出す。
 */
export const selectedChannels = (
  interaction: APIMessageComponentInteraction,
): SelectedChannel[] => {
  const resolved = "resolved" in interaction.data ? interaction.data.resolved : undefined;
  const channels = resolved !== undefined && "channels" in resolved ? resolved.channels : undefined;
  return selectedValues(interaction).flatMap((id) => {
    const channel = channels?.[id];
    return channel === undefined ? [] : [channel];
  });
};
