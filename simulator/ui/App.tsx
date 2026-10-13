import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { SimAction, SimLogEntry, SimMessage, SimState } from "../src/shared/types.ts";
import { buttonClass, ComponentView } from "./components.tsx";
import { CustomIdInspector, InspectProvider } from "./inspector.tsx";
import { JsonView } from "./json-view.tsx";
import { Markdown } from "./markdown.tsx";
import { ModalDialog } from "./ModalDialog.tsx";
import { rpc } from "./rpc.ts";

/**
 * 操作をシミュレータのサーバーに送る。結果は状態の更新として届くので待たない。
 */
const post = (action: SimAction): void => {
  rpc.action(action).catch((error: unknown) => console.error(error));
};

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
const MessageView = (props: {
  message: SimMessage;
  state: SimState;
  userId: string;
}): ReactNode => {
  const { message, state, userId } = props;
  const invoker = state.users.find((user) => user.id === message.interaction?.userId);
  const failure = message.failures[userId];
  return (
    <div
      className={`group -mx-4 px-4 py-1 hover:bg-black/5 ${message.ephemeralTo === undefined ? "" : "bg-primary/5"}`}
    >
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
          </div>
          {message.status === "thinking" ? (
            <div className="animate-pulse text-sm text-muted">disact-bot が考え中…</div>
          ) : null}
          {message.content === undefined || message.content === "" ? null : (
            <Markdown source={message.content} state={state} />
          )}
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

/**
 * ログの 1 件。開いたときだけ中身を色付けする（ハイライトは重いため）。
 */
const LogEntry = (props: {
  entry: SimLogEntry;
  onCustomId: (customId: string) => void;
}): ReactNode => {
  const { entry } = props;
  const [open, setOpen] = useState(false);
  const outgoing = entry.direction === "→";
  return (
    <details
      className="border-b border-surface-dark"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="flex cursor-pointer items-center gap-2 px-2 py-1.5 hover:bg-surface-dark">
        <span className="shrink-0 font-mono text-[10px] text-muted">
          {new Date(entry.time).toLocaleTimeString("ja-JP")}
        </span>
        <span
          className={`shrink-0 rounded-sm px-1 font-mono text-[10px] font-semibold whitespace-nowrap ${outgoing ? "bg-primary/30 text-[#c9cdfb]" : "bg-success/30 text-[#7ee2a1]"}`}
          title={outgoing ? "Bot への送信" : "Bot からの応答や API の呼び出し"}
        >
          {outgoing ? "→ Bot" : "← Bot"}
        </span>
        <span className="truncate">{entry.summary}</span>
      </summary>
      {open ? (
        <div className="bg-[#0d1117] px-3 py-2">
          <JsonView value={entry.payload} onCustomId={props.onCustomId} />
        </div>
      ) : null}
    </details>
  );
};

/** 右側のパネルで開いている区画 */
interface PanelSections {
  readonly logs: boolean;
  readonly inspector: boolean;
}

/**
 * 右側のパネルの、開閉できる区画。開いている区画で高さを分け合う。
 */
const PanelSection = (props: {
  title: string;
  open: boolean;
  onToggle: () => void;
  actions?: ReactNode;
  children: ReactNode;
}): ReactNode => (
  <section
    className={`flex min-h-0 flex-col border-b border-surface-dark ${props.open ? "flex-1" : "shrink-0"}`}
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

/**
 * 右側のパネル（ログと custom_id の解読）。2 つの区画は同時に開ける。
 */
const SidePanel = (props: {
  state: SimState;
  sections: PanelSections;
  onSectionsChange: (sections: PanelSections) => void;
  customId: string;
  onCustomIdChange: (customId: string) => void;
  onInspect: (customId: string) => void;
}): ReactNode => {
  const { sections } = props;
  return (
    <aside className="flex min-h-0 flex-col bg-surface-darker text-xs max-[1100px]:col-span-full max-[1100px]:border-t max-[1100px]:border-surface-dark">
      <PanelSection
        title={`ログ（${props.state.logs.length}）`}
        open={sections.logs}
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
        {[...props.state.logs].reverse().map((entry) => (
          <LogEntry key={entry.id} entry={entry} onCustomId={props.onInspect} />
        ))}
      </PanelSection>
      <PanelSection
        title="custom_id の解読"
        open={sections.inspector}
        onToggle={() => props.onSectionsChange({ ...sections, inspector: !sections.inspector })}
      >
        <CustomIdInspector customId={props.customId} onChange={props.onCustomIdChange} />
      </PanelSection>
    </aside>
  );
};

export const App = (): ReactNode => {
  const { state, connected } = useSimState();
  const [userId, setUserId] = useState("100000000000000001");
  const [channelId, setChannelId] = useState("600000000000000001");
  const [panelVisible, setPanelVisible] = useState(true);
  const [sections, setSections] = useState<PanelSections>({ logs: true, inspector: false });
  const [customId, setCustomId] = useState("");
  const inspect = (id: string) => {
    setCustomId(id);
    setPanelVisible(true);
    setSections((current) => ({ ...current, inspector: true }));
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

  // 新しいメッセージが届いたら、一番下までスクロールする
  const messagesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = messagesRef.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, [visible.length]);

  if (state === undefined) return <div className="p-8">シミュレータに接続しています…</div>;
  const modal = state.modals[userId];
  const channel = state.channels.find((item) => item.id === channelId);

  return (
    <InspectProvider value={inspect}>
      <div
        className={`grid h-screen ${!panelVisible ? "grid-cols-[240px_1fr]" : "grid-cols-[240px_1fr_420px] max-[1100px]:grid-cols-[200px_1fr] max-[1100px]:grid-rows-[1fr_35vh]"}`}
      >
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
              <MessageView key={message.id} message={message} state={state} userId={userId} />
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
            customId={customId}
            onCustomIdChange={setCustomId}
            onInspect={inspect}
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
          />
        )}
      </div>
    </InspectProvider>
  );
};
