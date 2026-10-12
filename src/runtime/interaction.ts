import type { APIInteraction, APIUser } from "discord-api-types/v10";
import { createContext, useContext } from "../core/hooks.ts";
import type { ModalRegistry } from "../modal/registry.ts";

/** 描画のきっかけになった interaction の情報 */
export interface InteractionInfo {
  /** interaction を伴わない描画（テストなど）では undefined */
  readonly interaction: APIInteraction | undefined;
  readonly user: APIUser | undefined;
  readonly guildId: string | undefined;
  readonly channelId: string | undefined;
  readonly locale: string | undefined;
}

const EMPTY_INFO: InteractionInfo = {
  interaction: undefined,
  user: undefined,
  guildId: undefined,
  channelId: undefined,
  locale: undefined,
};

/**
 * dispatch ごとの情報を描画中のコンポーネントに渡す。
 * state の保存キー（コンポーネントの位置）を短く保つため、Provider を 1 段にまとめている
 */
export interface RuntimeValue {
  readonly info: InteractionInfo;
  /** useModal の登録先。createDisact の外での描画では undefined */
  readonly modals: ModalRegistry | undefined;
}

export const RuntimeContext = createContext<RuntimeValue>({ info: EMPTY_INFO, modals: undefined });

/**
 * interaction から InteractionInfo を作る。
 */
export const interactionInfo = (interaction: APIInteraction | undefined): InteractionInfo => {
  if (interaction === undefined) return EMPTY_INFO;
  return {
    interaction,
    user: interaction.member?.user ?? interaction.user,
    guildId: interaction.guild_id,
    channelId: interaction.channel?.id,
    locale: "locale" in interaction ? interaction.locale : undefined,
  };
};

/**
 * 描画のきっかけになった interaction の情報を読む。
 */
export const useInteraction = (): InteractionInfo => {
  return useContext(RuntimeContext).info;
};
