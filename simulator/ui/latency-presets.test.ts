import { describe, expect, test } from "vite-plus/test";
import { LATENCY_PRESETS, presetOf } from "./latency-presets.ts";

describe("presetOf", () => {
  test("プリセットと同じ設定ならその名前を、違えば undefined を返す", () => {
    const [none, discord] = LATENCY_PRESETS;

    expect([
      presetOf(none?.latency ?? { interaction: { min: 1, max: 1 }, api: { min: 1, max: 1 } }),
      presetOf(discord?.latency ?? { interaction: { min: 1, max: 1 }, api: { min: 1, max: 1 } }),
      presetOf({ interaction: { min: 1, max: 2 }, api: { min: 0, max: 0 } }),
    ]).toStrictEqual(["なし", "Discord 相当", undefined]);
  });
});
