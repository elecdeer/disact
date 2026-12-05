import { describe, expect, test } from "vite-plus/test";
import type { SimInteraction, SimLogEntry } from "../src/shared/types.ts";
import { groupLogs } from "./log-groups.ts";

/**
 * テスト用のログを作る。
 */
const entry = (id: number, interactionId?: string, error = false): SimLogEntry => ({
  id,
  time: id,
  direction: "←",
  summary: `log ${id}`,
  payload: undefined,
  interactionId,
  status: undefined,
  durationMs: undefined,
  delayMs: 0,
  error,
});

const interaction = (id: string, messageIds: string[]): SimInteraction => ({
  id,
  kind: "component",
  label: id,
  userId: "1",
  channelId: "1",
  customId: undefined,
  pending: false,
  messageIds,
});

const INTERACTIONS = { a: interaction("a", ["m1"]), b: interaction("b", ["m1", "m2"]) };
const LOGS = [entry(1), entry(2, "a"), entry(3, "b"), entry(4, "a", true), entry(5, "b")];

describe("groupLogs", () => {
  test("interaction ごとにまとめ、新しく始まった操作から並べる", () => {
    const groups = groupLogs(LOGS, INTERACTIONS);

    expect(
      groups.map((group) => [group.key, group.entries.map((item) => item.id), group.error]),
    ).toStrictEqual([
      ["b", [3, 5], false],
      ["a", [2, 4], true],
      ["log-1", [1], false],
    ]);
  });

  test("メッセージを指定すると、そのメッセージに関わった操作だけにする", () => {
    expect(groupLogs(LOGS, INTERACTIONS, "m2").map((group) => group.key)).toStrictEqual(["b"]);
  });
});
