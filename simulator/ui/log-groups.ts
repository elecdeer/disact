import type { SimInteraction, SimLogEntry } from "../src/shared/types.ts";

/** ログを、1 回の操作（interaction）ごとにまとめたもの */
export interface LogGroup {
  readonly key: string;
  /** interaction に属さないログ（コマンドの登録など）なら undefined */
  readonly interaction: SimInteraction | undefined;
  /** 古い順 */
  readonly entries: readonly SimLogEntry[];
  /** どれかが失敗を表すか */
  readonly error: boolean;
}

/**
 * ログを interaction ごとにまとめ、新しい操作から順に並べる。
 * messageId を渡すと、そのメッセージに関わった interaction だけにする。
 */
export const groupLogs = (
  logs: readonly SimLogEntry[],
  interactions: Readonly<Record<string, SimInteraction>>,
  messageId?: string,
): LogGroup[] => {
  const groups = new Map<
    string,
    { interaction: SimInteraction | undefined; entries: SimLogEntry[] }
  >();
  for (const entry of logs) {
    const interaction =
      entry.interactionId === undefined ? undefined : interactions[entry.interactionId];
    const key = interaction?.id ?? `log-${entry.id}`;
    const group = groups.get(key) ?? { interaction, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return [...groups]
    .filter(
      ([, group]) =>
        messageId === undefined || group.interaction?.messageIds.includes(messageId) === true,
    )
    .map(([key, group]) => ({
      key,
      interaction: group.interaction,
      entries: group.entries,
      error: group.entries.some((entry) => entry.error),
    }))
    .reverse();
};
