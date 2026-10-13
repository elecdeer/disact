import { EventPublisher, os } from "@orpc/server";
import { decodeCustomId, isDisactCustomId } from "disact/testing";
import { z } from "zod";
import { simActionSchema } from "../shared/action.ts";
import type { CustomIdInspection, SimState } from "../shared/types.ts";
import type { Simulator } from "./simulator.ts";

/**
 * custom_id の中身を読み取る。
 */
export const inspectCustomId = (customId: string): CustomIdInspection => {
  const length = Array.from(customId).length;
  const data = decodeCustomId(customId);
  if (data === undefined) {
    return { length, kind: isDisactCustomId(customId) ? "unreadable" : "other" };
  }
  return {
    length,
    kind: "disact",
    view: data.view,
    version: data.version,
    handler: data.handler,
    payload:
      data.payload.kind === "inline"
        ? {
            storage: "inline",
            // 再帰的な JsonValue を RPC の型に通すと推論が重くなるので、JSON の文字列で渡す
            snapshotJson: JSON.stringify(data.payload.snapshot, null, 2),
          }
        : { storage: "store", instanceId: data.payload.instanceId },
  };
};

/**
 * ブラウザの UI が呼ぶ RPC の定義を作る。
 */
export const createRouter = (simulator: Simulator) => {
  // 状態の更新が詰まっても最新のものだけ送れば十分なので、溜めるのは 1 件だけにする
  const publisher = new EventPublisher<{ state: SimState }>({ maxBufferedEvents: 1 });
  simulator.subscribe((state) => publisher.publish("state", state));

  return {
    /** 状態を、接続時と変わるたびに送り続ける */
    state: os.handler(async function* ({ signal }) {
      // 初期状態を送っている間の変化を取りこぼさないよう、先に購読しておく
      const updates = publisher.subscribe("state", { signal });
      yield simulator.getState();
      yield* updates;
    }),
    action: os.input(simActionSchema).handler(async ({ input }) => {
      await simulator.handleAction(input);
    }),
    inspectCustomId: os.input(z.string()).handler(({ input }) => inspectCustomId(input)),
  };
};

export type SimRouter = ReturnType<typeof createRouter>;
