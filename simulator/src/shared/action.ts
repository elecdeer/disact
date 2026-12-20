import { z } from "zod";

// UI からサーバーへの操作。サーバーは受け取った値をこのスキーマで検証する

/** modal の入力欄に入れる値 */
export const simModalValueSchema = z
  .union([z.string(), z.array(z.string()), z.boolean(), z.number().int().min(0).max(0xffffff)])
  .optional();

/** 遅延の範囲（ミリ秒）。この範囲からランダムに選ぶ */
export const simDelayRangeSchema = z
  .object({ min: z.number().int().min(0).max(60_000), max: z.number().int().min(0).max(60_000) })
  .refine((range) => range.min <= range.max, "min は max 以下にしてください");

/** 本物の Discord のような遅延の設定 */
export const simLatencySchema = z.object({
  /** ユーザーが操作してから、Bot に interaction が届くまで */
  interaction: simDelayRangeSchema,
  /** Bot が Discord API（webhook の編集など）を呼んでから、応答が返るまで */
  api: simDelayRangeSchema,
});

export const simActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("command"),
    userId: z.string(),
    channelId: z.string(),
    name: z.string(),
  }),
  z.object({
    kind: z.literal("component"),
    userId: z.string(),
    messageId: z.string(),
    customId: z.string(),
    componentType: z.number().int(),
    values: z.array(z.string()).optional(),
  }),
  z.object({
    kind: z.literal("modal-submit"),
    userId: z.string(),
    values: z.record(z.string(), simModalValueSchema),
  }),
  z.object({ kind: z.literal("modal-close"), userId: z.string() }),
  z.object({ kind: z.literal("reset") }),
  z.object({ kind: z.literal("clear-logs") }),
  z.object({ kind: z.literal("dismiss"), userId: z.string(), messageId: z.string() }),
  z.object({ kind: z.literal("set-latency"), latency: simLatencySchema }),
]);

export type SimModalValue = z.infer<typeof simModalValueSchema>;
export type SimAction = z.infer<typeof simActionSchema>;
export type SimDelayRange = z.infer<typeof simDelayRangeSchema>;
export type SimLatency = z.infer<typeof simLatencySchema>;
