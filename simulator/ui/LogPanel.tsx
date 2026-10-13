import { type ReactNode, useMemo, useState } from "react";
import type { SimLogEntry, SimState } from "../src/shared/types.ts";
import { JsonView } from "./json-view.tsx";
import { groupLogs, type LogGroup } from "./log-groups.ts";

/**
 * HTTP のステータスの色。
 */
const statusClass = (entry: SimLogEntry): string =>
  entry.error
    ? "bg-danger/25 text-[#ff9a9c]"
    : entry.status !== undefined && entry.status < 300
      ? "bg-success/25 text-[#7ee2a1]"
      : "bg-secondary/60 text-fg";

/**
 * 値を JSON にしてクリップボードに写すボタン。
 */
const CopyButton = (props: { value: unknown }): ReactNode => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="cursor-pointer rounded bg-secondary/40 px-2 py-0.5 text-[10px] text-fg hover:bg-secondary/70"
      onClick={() => {
        navigator.clipboard
          .writeText(JSON.stringify(props.value, null, 2) ?? "")
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          })
          .catch((error: unknown) => console.error(error));
      }}
    >
      {copied ? "コピーしました" : "JSON をコピー"}
    </button>
  );
};

/**
 * ログの 1 件。開いたときだけ中身を色付けする（ハイライトは重いため）。
 */
const LogEntryView = (props: {
  entry: SimLogEntry;
  nested: boolean;
  onCustomId: (customId: string) => void;
}): ReactNode => {
  const { entry } = props;
  const [open, setOpen] = useState(false);
  const outgoing = entry.direction === "→";
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary
        className={`flex cursor-pointer items-center gap-2 py-1 pr-2 hover:bg-surface-dark ${props.nested ? "pl-5" : "pl-2"}`}
      >
        <span className="shrink-0 font-mono text-[10px] text-muted">
          {new Date(entry.time).toLocaleTimeString("ja-JP")}
        </span>
        <span
          className={`shrink-0 rounded-sm px-1 font-mono text-[10px] font-semibold whitespace-nowrap ${outgoing ? "bg-primary/30 text-[#c9cdfb]" : "bg-surface-dark text-muted"}`}
          title={outgoing ? "Bot への送信" : "Bot からの応答や API の呼び出し"}
        >
          {outgoing ? "→ Bot" : "← Bot"}
        </span>
        <span className={`min-w-0 flex-1 truncate ${entry.error ? "text-[#ff9a9c]" : ""}`}>
          {entry.summary}
        </span>
        {entry.delayMs === 0 ? null : (
          <span
            className="shrink-0 rounded-sm bg-[#f0b232]/20 px-1 font-mono text-[10px] text-[#f0b232]"
            title="シミュレータが入れた遅延"
          >
            +{entry.delayMs}ms
          </span>
        )}
        {entry.durationMs === undefined ? null : (
          <span className="shrink-0 font-mono text-[10px] text-muted">{entry.durationMs}ms</span>
        )}
        {entry.status === undefined && !entry.error ? null : (
          <span
            className={`shrink-0 rounded-sm px-1 font-mono text-[10px] font-semibold ${statusClass(entry)}`}
          >
            {entry.status ?? "失敗"}
          </span>
        )}
      </summary>
      {open ? (
        <div className="bg-[#0d1117] px-3 py-2">
          <div className="mb-1 flex justify-end">
            <CopyButton value={entry.payload} />
          </div>
          <JsonView value={entry.payload} onCustomId={props.onCustomId} />
        </div>
      ) : null}
    </details>
  );
};

/**
 * 1 回の操作のログのまとまり。
 */
const LogGroupView = (props: {
  group: LogGroup;
  state: SimState;
  onCustomId: (customId: string) => void;
}): ReactNode => {
  const { group } = props;
  if (group.interaction === undefined) {
    return (
      <div className="border-b border-surface-dark">
        {group.entries.map((entry) => (
          <LogEntryView key={entry.id} entry={entry} nested={false} onCustomId={props.onCustomId} />
        ))}
      </div>
    );
  }
  const user = props.state.users.find((item) => item.id === group.interaction?.userId);
  return (
    <div
      className={`border-b border-l-2 border-b-surface-dark ${group.error ? "border-l-danger" : "border-l-primary/60"}`}
    >
      <div className="flex items-center gap-2 bg-surface-dark/40 px-2 py-1">
        <span className="min-w-0 flex-1 truncate font-semibold">{group.interaction.label}</span>
        <span className="shrink-0 text-[10px] text-muted">{user?.globalName}</span>
      </div>
      {group.entries.map((entry) => (
        <LogEntryView key={entry.id} entry={entry} nested onCustomId={props.onCustomId} />
      ))}
    </div>
  );
};

/**
 * Bot とのやり取りのログ。操作ごとにまとめ、メッセージで絞り込める。
 */
export const LogPanel = (props: {
  state: SimState;
  messageFilter: string | undefined;
  onClearFilter: () => void;
  onCustomId: (customId: string) => void;
}): ReactNode => {
  const { state, messageFilter } = props;
  const groups = useMemo(
    () => groupLogs(state.logs, state.interactions, messageFilter),
    [state.logs, state.interactions, messageFilter],
  );
  return (
    <>
      {messageFilter === undefined ? null : (
        <div className="sticky top-0 z-10 flex items-center gap-2 bg-primary/25 px-2 py-1">
          <span className="flex-1">選んだメッセージに関わる操作だけを表示しています</span>
          <button
            type="button"
            className="cursor-pointer rounded px-1.5 hover:bg-primary/40"
            onClick={props.onClearFilter}
          >
            ✕ 解除
          </button>
        </div>
      )}
      {groups.length === 0 ? <div className="p-3 text-muted">ログはありません</div> : null}
      {groups.map((group) => (
        <LogGroupView key={group.key} group={group} state={state} onCustomId={props.onCustomId} />
      ))}
    </>
  );
};
