import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { SimMessage, SimState } from "../src/shared/types.ts";
import { buttonClass, ComponentView } from "./components.tsx";
import { CustomIdInspector, InspectProvider } from "./inspector.tsx";
import { LatencySettings } from "./LatencySettings.tsx";
import { LogPanel } from "./LogPanel.tsx";
import { Markdown } from "./markdown.tsx";
import { ModalDialog } from "./ModalDialog.tsx";
import { LoadingDots, PendingProvider } from "./pending.tsx";
import {
  isBoolean,
  isNumber,
  isString,
  useMediaQuery,
  usePersistentState,
} from "./persistent-state.ts";
import { ResizeHandle } from "./ResizeHandle.tsx";
import { post, rpc } from "./rpc.ts";

/** 接続が切れたときに、つなぎ直すまで待つ時間 */
const RECONNECT_DELAY_MS = 1000;

/**
 * サーバーの状態を受け取り続ける。接続が切れたらつなぎ直す。
 */
const useSimState = (): { state: SimState | undefined; connected: boolean } => {
  const [state, setState] = useState<SimState>();
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const run = async () => {
      while (!signal.aborted) {
        try {
          const iterator = await rpc.state(undefined, { signal });
          for await (const next of iterator) {
            setConnected(true);
            setState(next);
          }
        } catch {
          // 下でつなぎ直す
        }
        setConnected(false);
        if (!signal.aborted)
          await new Promise((resolve) => setTimeout(resolve, RECONNECT_DELAY_MS));
      }
    };
    void run();
    return () => controller.abort();
  }, []);
  return { state, connected };
};

/**
 * 1 件のメッセージ。
 */
/** 編集されたメッセージを目立たせる時間 */
const FLASH_MS = 1200;

/**
 * 値が変わってからしばらくの間 true を返す。最初の描画では true にしない。
 */
const useFlash = (value: unknown): boolean => {
  const [flashing, setFlashing] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (value === undefined) return;
    setFlashing(true);
    const timer = setTimeout(() => setFlashing(false), FLASH_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return flashing;
};

const MessageView = (props: {
  message: SimMessage;
  state: SimState;
  userId: string;
  highlighted: boolean;
  onShowLogs: () => void;
}): ReactNode => {
  const { message, state, userId } = props;
  const invoker = state.users.find((user) => user.id === message.interaction?.userId);
  const failure = message.failures[userId];
  const flashing = useFlash(message.editedAt);
  // 操作している本人の画面でだけ、応答を待っている部品を読み込み中にする
  const pending = useMemo(
    () =>
      new Set(
        Object.values(state.interactions).flatMap((interaction) =>
          interaction.pending &&
          interaction.kind === "component" &&
          interaction.userId === userId &&
          interaction.messageIds.includes(message.id) &&
          interaction.customId !== undefined
            ? [interaction.customId]
            : [],
        ),
      ),
    [state.interactions, userId, message.id],
  );
  return (
    <div
      className={`group relative -mx-4 px-4 py-1 transition-colors duration-700 ${flashing ? "bg-[#f0b232]/15" : props.highlighted ? "bg-primary/15" : message.ephemeralTo === undefined ? "hover:bg-black/5" : "bg-primary/5 hover:bg-primary/10"}`}
    >
      <button
        type="button"
        className="absolute top-0 right-4 hidden -translate-y-1/2 cursor-pointer rounded border border-surface-darker bg-surface px-2 py-0.5 text-xs text-muted shadow group-hover:block hover:text-fg"
        title="このメッセージに関わる操作のログだけを表示"
        onClick={props.onShowLogs}
      >
        ログ
      </button>
      {message.interaction === undefined ? null : (
        <div className="mb-0.5 text-xs text-muted">
          ↱ <span className="text-fg">{invoker?.globalName ?? "?"}</span> が{" "}
          <span className="font-medium text-[#c9cdfb]">/{message.interaction.commandName}</span>{" "}
          を使用しました
        </div>
      )}
      <div className="flex gap-4">
        <div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-lg">
          🤖
        </div>
        <div className="min-w-0 max-w-[600px] flex-1">
          <div className="mb-0.5 flex items-baseline gap-1">
            <span className="font-medium">disact-bot</span>
            <span className="rounded-sm bg-primary px-1 text-[10px] font-semibold text-white">
              アプリ
            </span>
            <span className="ml-1 text-xs text-muted">
              {new Date(message.createdAt).toLocaleTimeString("ja-JP")}
            </span>
            {message.editedAt === undefined ? null : (
              <span
                className="text-[10px] text-muted"
                title={`${new Date(message.editedAt).toLocaleTimeString("ja-JP")} に編集`}
              >
                (編集済)
              </span>
            )}
          </div>
          {message.status === "thinking" ? (
            <div className="animate-pulse text-sm text-muted">disact-bot が考え中…</div>
          ) : null}
          {message.content === undefined || message.content === "" ? null : (
            <Markdown source={message.content} state={state} />
          )}
          <PendingProvider value={pending}>
            {message.components.map((component, index) => (
              <ComponentView
                // メッセージの更新で中身が変わったら作り直すよう、内容も key に含める
                key={`${index}-${JSON.stringify(component).length}`}
                component={component}
                state={state}
                interact={(customId, componentType, values) =>
                  post({
                    kind: "component",
                    userId,
                    messageId: message.id,
                    customId,
                    componentType,
                    values: values === undefined ? undefined : [...values],
                  })
                }
              />
            ))}
          </PendingProvider>
          {failure === undefined ? null : (
            <div className="mt-1 text-sm">
              <span className="text-danger">
                ⚠{" "}
                {message.status === "failed"
                  ? "アプリケーションが応答しませんでした"
                  : "インタラクションに失敗しました"}
              </span>
              <div className="text-xs break-all text-muted">{failure}</div>
            </div>
          )}
          {message.ephemeralTo === undefined ? null : (
            <div className="mt-1 text-xs text-muted">👁 これはあなただけに表示されています</div>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * 送ったコマンドの、Bot の応答を待っている間の表示。Discord の「コマンドを送信中」にあたる。
 */
const PendingCommand = (props: { label: string; userName: string }): ReactNode => (
  <div className="-mx-4 px-4 py-1 opacity-70">
    <div className="mb-0.5 text-xs text-muted">
      ↱ <span className="text-fg">{props.userName}</span> が{" "}
      <span className="font-medium text-[#c9cdfb]">{props.label}</span> を使用しました
    </div>
    <div className="flex gap-4">
      <div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/60 text-lg">
        🤖
      </div>
      <div className="flex items-center gap-2 text-sm text-muted">
        <LoadingDots />
        コマンドを送信しています…
      </div>
    </div>
  </div>
);

/**
 * スラッシュコマンドの入力欄。
 */
const CommandBar = (props: { state: SimState; onRun: (name: string) => void }): ReactNode => {
  const [input, setInput] = useState("");
  const matches = props.state.commands.filter((command) =>
    `/${command.name}`.startsWith(input.trim() === "" ? "/" : input.trim()),
  );
  const run = (name: string) => {
    props.onRun(name);
    setInput("");
  };
  return (
    <div className="relative px-4 pb-6">
      {input.startsWith("/") && matches.length > 0 ? (
        <div className="absolute right-4 bottom-full left-4 flex flex-col rounded-lg bg-surface-dark p-2 shadow-xl">
          {matches.map((command) => (
            <button
              key={command.id}
              type="button"
              className="cursor-pointer rounded px-2 py-2 text-left text-sm text-muted hover:bg-secondary"
              onClick={() => run(command.name)}
            >
              <span className="font-semibold text-fg">/{command.name}</span> {command.description}
            </button>
          ))}
        </div>
      ) : null}
      <input
        className="w-full rounded-lg bg-input p-3 text-fg outline-none placeholder:text-muted"
        value={input}
        placeholder={
          props.state.commands.length === 0
            ? "コマンドが登録されていません（Bot の登録スクリプトを実行してください）"
            : "/ でコマンドを入力"
        }
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => {
          const [first] = matches;
          if (event.key === "Enter" && first !== undefined) run(first.name);
        }}
      />
    </div>
  );
};

/** 右側のパネルで開いている区画 */
interface PanelSections {
  readonly logs: boolean;
  readonly inspector: boolean;
}

const isPanelSections = (value: unknown): value is PanelSections =>
  typeof value === "object" &&
  value !== null &&
  "logs" in value &&
  typeof value.logs === "boolean" &&
  "inspector" in value &&
  typeof value.inspector === "boolean";

/**
 * 右側のパネルの、開閉できる区画。
 */
const PanelSection = (props: {
  title: string;
  open: boolean;
  grow: number;
  onToggle: () => void;
  actions?: ReactNode;
  children: ReactNode;
}): ReactNode => (
  <section
    className={`flex min-h-0 flex-col border-b border-surface-dark ${props.open ? "basis-0" : "shrink-0"}`}
    style={props.open ? { flexGrow: props.grow } : undefined}
  >
    <div className="flex shrink-0 items-center gap-2 bg-surface-dark/40 px-2">
      <button
        type="button"
        className="flex flex-1 cursor-pointer items-center gap-1.5 py-2 text-left font-semibold text-fg"
        aria-expanded={props.open}
        onClick={props.onToggle}
      >
        <span className="w-3 text-muted">{props.open ? "▾" : "▸"}</span>
        {props.title}
      </button>
      {props.actions}
    </div>
    {props.open ? <div className="min-h-0 flex-1 overflow-y-auto">{props.children}</div> : null}
  </section>
);

/** 区画の高さの割合の範囲（どちらかが潰れきらないようにする） */
const MIN_SPLIT = 0.15;
const MAX_SPLIT = 0.85;

/**
 * 右側のパネル（ログと custom_id の解読）。2 つの区画は同時に開け、境目をドラッグして高さを分けられる。
 */
const SidePanel = (props: {
  state: SimState;
  sections: PanelSections;
  onSectionsChange: (sections: PanelSections) => void;
  split: number;
  onSplitChange: (split: number) => void;
  customId: string;
  onCustomIdChange: (customId: string) => void;
  onInspect: (customId: string) => void;
  messageFilter: string | undefined;
  onClearFilter: () => void;
  resizeHandle: ReactNode;
}): ReactNode => {
  const { sections } = props;
  const panelRef = useRef<HTMLElement>(null);
  const splitAtStart = useRef(props.split);
  return (
    <aside
      ref={panelRef}
      className="relative flex min-h-0 flex-col bg-surface-darker text-xs max-[1100px]:col-span-full max-[1100px]:border-t max-[1100px]:border-surface-dark"
    >
      {props.resizeHandle}
      <PanelSection
        title={`ログ（${props.state.logs.length}）`}
        open={sections.logs}
        // 片方だけ開いているときは、その区画が高さをすべて使う
        grow={sections.inspector ? props.split : 1}
        onToggle={() => props.onSectionsChange({ ...sections, logs: !sections.logs })}
        actions={
          <button
            type="button"
            className="cursor-pointer rounded px-2 py-0.5 text-muted hover:bg-secondary/40 hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
            disabled={props.state.logs.length === 0}
            onClick={() => post({ kind: "clear-logs" })}
          >
            クリア
          </button>
        }
      >
        <LogPanel
          state={props.state}
          messageFilter={props.messageFilter}
          onClearFilter={props.onClearFilter}
          onCustomId={props.onInspect}
        />
      </PanelSection>
      {sections.logs && sections.inspector ? (
        <ResizeHandle
          axis="y"
          className="relative -my-1 h-2 shrink-0"
          label="ドラッグでログと解読の高さを変える"
          onResizeStart={() => {
            splitAtStart.current = props.split;
          }}
          onResize={(delta) => {
            const height = panelRef.current?.clientHeight ?? 1;
            props.onSplitChange(
              Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, splitAtStart.current + delta / height)),
            );
          }}
        />
      ) : null}
      <PanelSection
        title="custom_id の解読"
        open={sections.inspector}
        grow={sections.logs ? 1 - props.split : 1}
        onToggle={() => props.onSectionsChange({ ...sections, inspector: !sections.inspector })}
      >
        <CustomIdInspector customId={props.customId} onChange={props.onCustomIdChange} />
      </PanelSection>
    </aside>
  );
};

/** パネルの大きさの範囲 */
const PANEL_WIDTH = { initial: 420, min: 280, max: 900 };
const PANEL_HEIGHT = { initial: 300, min: 120, max: 700 };
/** 狭い画面ではパネルを下に置く */
const NARROW_QUERY = "(max-width: 1100px)";

/**
 * 値を範囲に収める。
 */
const clamp = (value: number, range: { min: number; max: number }): number =>
  Math.min(range.max, Math.max(range.min, value));

export const App = (): ReactNode => {
  const { state, connected } = useSimState();
  // 画面の好みは再読み込みしても残す
  const [userId, setUserId] = usePersistentState("userId", "100000000000000001", isString);
  const [channelId, setChannelId] = usePersistentState("channelId", "600000000000000001", isString);
  const [panelVisible, setPanelVisible] = usePersistentState("panelVisible", true, isBoolean);
  const [sections, setSections] = usePersistentState<PanelSections>(
    "panelSections",
    { logs: true, inspector: false },
    isPanelSections,
  );
  const [panelWidth, setPanelWidth] = usePersistentState(
    "panelWidth",
    PANEL_WIDTH.initial,
    isNumber,
  );
  const [panelHeight, setPanelHeight] = usePersistentState(
    "panelHeight",
    PANEL_HEIGHT.initial,
    isNumber,
  );
  const [split, setSplit] = usePersistentState("panelSplit", 0.6, isNumber);
  const narrow = useMediaQuery(NARROW_QUERY);
  const sizeAtStart = useRef(0);
  const [customId, setCustomId] = useState("");
  const [messageFilter, setMessageFilter] = useState<string>();
  const inspect = (id: string) => {
    setCustomId(id);
    setPanelVisible(true);
    setSections((current) => ({ ...current, inspector: true }));
  };
  const showLogsFor = (messageId: string) => {
    setMessageFilter(messageId);
    setPanelVisible(true);
    setSections((current) => ({ ...current, logs: true }));
  };
  const visible = useMemo(
    () =>
      (state?.messages ?? []).filter(
        (message) =>
          message.channelId === channelId &&
          (message.ephemeralTo === undefined || message.ephemeralTo === userId),
      ),
    [state, channelId, userId],
  );

  const pendingCount = Object.values(state?.interactions ?? {}).filter(
    (interaction) => interaction.pending && interaction.kind === "command",
  ).length;
  // 新しいメッセージや送信中のコマンドが増えたら、一番下までスクロールする
  const messagesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = messagesRef.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, [visible.length, pendingCount]);

  if (state === undefined) return <div className="p-8">シミュレータに接続しています…</div>;
  const modal = state.modals[userId];
  const channel = state.channels.find((item) => item.id === channelId);
  // 絞り込んだメッセージが消えたら（全消去など）、絞り込みも外す
  const filter = state.messages.some((message) => message.id === messageFilter)
    ? messageFilter
    : undefined;
  const pendingCommands = Object.values(state.interactions).filter(
    (interaction) =>
      interaction.pending &&
      interaction.kind === "command" &&
      interaction.userId === userId &&
      interaction.channelId === channelId,
  );
  const width = clamp(panelWidth, PANEL_WIDTH);
  const height = clamp(panelHeight, PANEL_HEIGHT);
  const gridStyle: CSSProperties = !panelVisible
    ? { gridTemplateColumns: narrow ? "200px minmax(0, 1fr)" : "240px minmax(0, 1fr)" }
    : narrow
      ? {
          gridTemplateColumns: "200px minmax(0, 1fr)",
          gridTemplateRows: `minmax(0, 1fr) ${height}px`,
        }
      : { gridTemplateColumns: `240px minmax(0, 1fr) ${width}px` };
  // modal の背景はパネルを覆わず、modal を開いたまま custom_id の解読などを使えるようにする
  const backdropStyle: CSSProperties | undefined = !panelVisible
    ? undefined
    : narrow
      ? { bottom: height }
      : { right: width };

  return (
    <InspectProvider value={inspect}>
      <div className="grid h-screen" style={gridStyle}>
        <aside className="flex min-h-0 flex-col gap-1 overflow-y-auto bg-surface-dark px-2 py-3">
          <div className="mb-2 border-b border-surface-darker px-2 pb-3 font-bold">
            disact シミュレータ
          </div>
          {state.channels.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`cursor-pointer rounded px-2 py-1.5 text-left ${item.id === channelId ? "bg-secondary/60 text-fg" : "text-muted hover:bg-secondary/30 hover:text-fg"}`}
              onClick={() => setChannelId(item.id)}
            >
              <span className="mr-1.5 text-muted">#</span>
              {item.name}
            </button>
          ))}
          <label className="mt-auto flex flex-col gap-1.5 p-2 text-xs text-muted">
            操作するユーザー
            <select
              className="rounded border border-surface-darker bg-surface-darker p-2 text-sm text-fg"
              value={userId}
              onChange={(event) => setUserId(event.target.value)}
            >
              {state.users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.globalName}（@{user.username}）
                </option>
              ))}
            </select>
          </label>
          <LatencySettings latency={state.latency} />
          <div className="flex flex-col gap-1.5 p-2 text-xs text-muted">
            <div className="break-all">送信先: {state.botUrl}</div>
            <div className="break-all">公開鍵: {state.publicKey}</div>
            <button
              type="button"
              className={buttonClass("secondary")}
              onClick={() => setPanelVisible(!panelVisible)}
            >
              パネルを{panelVisible ? "隠す" : "表示"}
            </button>
            <button
              type="button"
              className={buttonClass("danger")}
              onClick={() => post({ kind: "reset" })}
            >
              メッセージを消去
            </button>
          </div>
        </aside>
        <main className="flex min-h-0 flex-col">
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-surface-darker px-4 font-semibold shadow-sm">
            <span className="text-xl text-muted">#</span>
            {channel?.name}
            {connected ? null : (
              <span className="ml-auto rounded bg-danger/20 px-2 py-0.5 text-xs font-normal text-danger">
                サーバーとの接続が切れています。再接続しています…
              </span>
            )}
          </header>
          <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-4" ref={messagesRef}>
            {visible.map((message) => (
              <MessageView
                key={message.id}
                message={message}
                state={state}
                userId={userId}
                highlighted={message.id === filter}
                onShowLogs={() => showLogsFor(message.id)}
              />
            ))}
            {pendingCommands.map((interaction) => (
              <PendingCommand
                key={interaction.id}
                label={interaction.label}
                userName={state.users.find((user) => user.id === userId)?.globalName ?? "?"}
              />
            ))}
          </div>
          <CommandBar
            state={state}
            onRun={(name) => post({ kind: "command", userId, channelId, name })}
          />
        </main>
        {!panelVisible ? null : (
          <SidePanel
            state={state}
            sections={sections}
            onSectionsChange={setSections}
            split={clamp(split, { min: MIN_SPLIT, max: MAX_SPLIT })}
            onSplitChange={setSplit}
            customId={customId}
            onCustomIdChange={setCustomId}
            onInspect={inspect}
            messageFilter={filter}
            onClearFilter={() => setMessageFilter(undefined)}
            resizeHandle={
              narrow ? (
                <ResizeHandle
                  axis="y"
                  className="absolute inset-x-0 -top-1 h-2"
                  label="ドラッグでパネルの高さを変える"
                  onResizeStart={() => {
                    sizeAtStart.current = height;
                  }}
                  onResize={(delta) =>
                    setPanelHeight(clamp(sizeAtStart.current - delta, PANEL_HEIGHT))
                  }
                />
              ) : (
                <ResizeHandle
                  axis="x"
                  className="absolute inset-y-0 -left-1 w-2"
                  label="ドラッグでパネルの幅を変える"
                  onResizeStart={() => {
                    sizeAtStart.current = width;
                  }}
                  onResize={(delta) =>
                    setPanelWidth(clamp(sizeAtStart.current - delta, PANEL_WIDTH))
                  }
                />
              )
            }
          />
        )}
        {modal === undefined ? null : (
          <ModalDialog
            // 別の modal に切り替わったら入力を作り直す
            key={modal.customId}
            modal={modal}
            state={state}
            onSubmit={(values) => post({ kind: "modal-submit", userId, values })}
            onClose={() => post({ kind: "modal-close", userId })}
            backdropStyle={backdropStyle}
          />
        )}
      </div>
    </InspectProvider>
  );
};
