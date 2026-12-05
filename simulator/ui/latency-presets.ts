import type { SimLatency } from "../src/shared/types.ts";

/** よく使う遅延の設定 */
export const LATENCY_PRESETS: readonly { readonly name: string; readonly latency: SimLatency }[] = [
  { name: "なし", latency: { interaction: { min: 0, max: 0 }, api: { min: 0, max: 0 } } },
  {
    name: "Discord 相当",
    latency: { interaction: { min: 50, max: 150 }, api: { min: 80, max: 250 } },
  },
  {
    name: "遅い回線",
    latency: { interaction: { min: 300, max: 800 }, api: { min: 400, max: 1200 } },
  },
];

/**
 * 設定がどのプリセットと同じかを返す。どれでもなければ undefined。
 */
export const presetOf = (latency: SimLatency): string | undefined =>
  LATENCY_PRESETS.find((preset) => JSON.stringify(preset.latency) === JSON.stringify(latency))
    ?.name;
