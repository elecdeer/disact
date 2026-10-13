import { z } from "zod";

// UI からサーバーへの操作。サーバーは受け取った値をこのスキーマで検証する

/** modal の入力欄に入れる値 */
export const simModalValueSchema = z
  .union([z.string(), z.array(z.string()), z.boolean()])
  .optional();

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
]);

export type SimModalValue = z.infer<typeof simModalValueSchema>;
export type SimAction = z.infer<typeof simActionSchema>;
