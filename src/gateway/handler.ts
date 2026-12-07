import type { APIInteraction } from "discord-api-types/v10";
import { type Disact, disactSettings } from "../runtime/app.ts";
import { createBackgroundTasks } from "../runtime/background.ts";
import { sendInteractionCallback } from "../runtime/rest.ts";
import { createInteractionRouter, type InteractionRouterOptions } from "../runtime/router.ts";

export interface GatewayHandlerOptions extends InteractionRouterOptions {
  /**
   * 処理中の例外、callback の送信の失敗、応答の後も続く処理の失敗を受け取る。
   * 省略時は console.error に出す
   */
  readonly onError?: (error: unknown) => void;
}

/**
 * interaction を処理した結果。
 * - responded: 最初の応答を callback エンドポイントに送った
 * - unhandled: disact も fallback も処理しなかった（何も送っていない）
 * - failed: 処理か callback の送信が失敗した（onError に渡した）
 */
export type GatewayHandleResult = "responded" | "unhandled" | "failed";

export interface GatewayHandler {
  /**
   * Gateway で受け取った interaction（INTERACTION_CREATE の d）を処理し、最初の応答を REST で送る。
   * 応答を送り終えたら解決する。例外は onError に渡し、reject しない
   */
  readonly handle: (interaction: APIInteraction) => Promise<GatewayHandleResult>;
  /** 処理中の interaction と、応答の後も続く処理（webhook での更新など）がすべて終わるのを待つ */
  readonly drain: () => Promise<void>;
}

/**
 * Gateway（discord.js などの常駐 Bot）で受け取った interaction を処理する handler を作る。
 * 署名の検証や HTTP を通さず、最初の応答は callback エンドポイントに、2 回目以降は webhook で送る。
 * 応答の後も続く処理は handler の中で追跡するので、終了時に drain で待てる。
 */
export const createGatewayHandler = (
  app: Disact,
  options: GatewayHandlerOptions = {},
): GatewayHandler => {
  const onError = options.onError ?? ((error: unknown) => console.error(error));
  const tasks = createBackgroundTasks(onError);
  const route = createInteractionRouter(app, options);
  const { rest } = disactSettings(app);

  /**
   * 最初の応答を作って callback エンドポイントに送る。
   */
  const process = async (interaction: APIInteraction): Promise<GatewayHandleResult> => {
    // callback が届く前の webhook の操作を待たせる。失敗した場合も、待たせ続けず続きの処理を失敗させる
    const acknowledged = Promise.withResolvers<void>();
    try {
      const response = await route(interaction, {
        waitUntil: tasks.waitUntil,
        acknowledged: acknowledged.promise,
      });
      if (response === undefined) return "unhandled";
      await sendInteractionCallback(interaction, response, rest);
      return "responded";
    } catch (error) {
      onError(error);
      return "failed";
    } finally {
      acknowledged.resolve();
    }
  };

  return {
    handle: (interaction) => {
      const result = process(interaction);
      // 終了時に、まだ最初の応答を送っていない interaction も待てるようにする
      tasks.waitUntil(result);
      return result;
    },
    drain: tasks.drain,
  };
};
