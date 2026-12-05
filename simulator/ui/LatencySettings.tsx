import { type ReactNode, useState } from "react";
import type { SimDelayRange, SimLatency } from "../src/shared/types.ts";
import { LATENCY_PRESETS, presetOf } from "./latency-presets.ts";
import { post } from "./rpc.ts";

/**
 * 遅延の範囲の入力欄。入力中は手元にだけ持ち、確定（フォーカスを外すか Enter）したら送る。
 */
const RangeInput = (props: {
  label: string;
  range: SimDelayRange;
  onCommit: (range: SimDelayRange) => void;
}): ReactNode => {
  const [draft, setDraft] = useState<{ min: string; max: string }>();
  const shown = draft ?? { min: String(props.range.min), max: String(props.range.max) };
  const commit = () => {
    if (draft === undefined) return;
    setDraft(undefined);
    const min = Math.max(0, Math.round(Number(draft.min)));
    const max = Math.max(0, Math.round(Number(draft.max)));
    if (!Number.isFinite(min) || !Number.isFinite(max)) return;
    // 大小が逆なら入れ替える
    props.onCommit({ min: Math.min(min, max), max: Math.max(min, max) });
  };
  const input = (key: "min" | "max") => (
    <input
      type="number"
      min={0}
      step={50}
      className="w-0 min-w-0 flex-1 rounded border border-surface-darker bg-surface-darker px-1.5 py-1 text-right text-xs text-fg outline-none focus:border-primary"
      value={shown[key]}
      aria-label={`${props.label}の${key === "min" ? "最小" : "最大"}（ミリ秒）`}
      onChange={(event) => setDraft({ ...shown, [key]: event.target.value })}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
  return (
    <div className="flex flex-col gap-0.5">
      <span>{props.label}</span>
      <div className="flex items-center gap-1">
        {input("min")}
        <span>〜</span>
        {input("max")}
        <span>ms</span>
      </div>
    </div>
  );
};

/**
 * 本物の Discord のような遅延の設定。
 */
export const LatencySettings = (props: { latency: SimLatency }): ReactNode => {
  const { latency } = props;
  const preset = presetOf(latency);
  const update = (next: SimLatency) => post({ kind: "set-latency", latency: next });
  return (
    <div className="flex flex-col gap-1.5 p-2 text-xs text-muted">
      <div className="flex items-center gap-2">
        <span className="flex-1">遅延</span>
        <select
          className="rounded border border-surface-darker bg-surface-darker px-1.5 py-1 text-xs text-fg"
          value={preset ?? ""}
          onChange={(event) => {
            const chosen = LATENCY_PRESETS.find((item) => item.name === event.target.value);
            if (chosen !== undefined) update(chosen.latency);
          }}
        >
          {preset === undefined ? <option value="">カスタム</option> : null}
          {LATENCY_PRESETS.map((item) => (
            <option key={item.name} value={item.name}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      <RangeInput
        label="Bot への配送"
        range={latency.interaction}
        onCommit={(range) => update({ ...latency, interaction: range })}
      />
      <RangeInput
        label="API の応答"
        range={latency.api}
        onCommit={(range) => update({ ...latency, api: range })}
      />
    </div>
  );
};
