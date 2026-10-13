import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { SimAction, SimMessage, SimState } from "../src/shared/types.ts";
import { ComponentView, Markdown } from "./components.tsx";
import { ModalDialog } from "./ModalDialog.tsx";

/**
 * 操作をシミュレータのサーバーに送る。
 */
const post = (action: SimAction): void => {
  void fetch("/sim/action", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(action),
  });
};

/**
 * サーバーの状態を SSE で受け取り続ける。
 */
const useSimState = (): SimState | undefined => {
  const [state, setState] = useState<SimState>();
  useEffect(() => {
    const source = new EventSource("/sim/events");
    // サーバーは SimState を JSON にして送る
    source.onmessage = (event: MessageEvent<string>) =>
      setState(JSON.parse(event.data) as SimState);
    return () => source.close();
  }, []);
  return state;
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
  return (
    <div className={`message${message.ephemeralTo === undefined ? "" : " ephemeral"}`}>
      {message.interaction === undefined ? null : (
        <div className="reply">
          {invoker?.globalName ?? "?"} が{" "}
          <span className="command">/{message.interaction.commandName}</span> を使用しました
        </div>
      )}
      <div className="author">
        disact-bot <span className="badge">アプリ</span>
        <span className="time">{new Date(message.createdAt).toLocaleTimeString("ja-JP")}</span>
      </div>
      {message.status === "thinking" ? <div className="thinking">考え中…</div> : null}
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
              values,
            })
          }
        />
      ))}
      {message.ephemeralTo === undefined ? null : (
        <div className="ephemeral-note">👁 これはあなただけに表示されています</div>
      )}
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
    <div className="command-bar">
      {input.startsWith("/") && matches.length > 0 ? (
        <div className="command-list">
          {matches.map((command) => (
            <button key={command.id} type="button" onClick={() => run(command.name)}>
              <span className="command">/{command.name}</span> {command.description}
            </button>
          ))}
        </div>
      ) : null}
      <input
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
 * Bot とのやり取りの記録。
 */
const LogPanel = (props: { state: SimState }): ReactNode => (
  <div className="logs">
    {[...props.state.logs].reverse().map((entry) => (
      <details key={entry.id}>
        <summary>
          <span className="time">{new Date(entry.time).toLocaleTimeString("ja-JP")}</span>{" "}
          {entry.direction} {entry.summary}
        </summary>
        <pre>{JSON.stringify(entry.payload, null, 2)}</pre>
      </details>
    ))}
  </div>
);

export const App = (): ReactNode => {
  const state = useSimState();
  const [userId, setUserId] = useState("100000000000000001");
  const [channelId, setChannelId] = useState("600000000000000001");
  const [showLogs, setShowLogs] = useState(true);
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

  if (state === undefined) return <div className="loading">シミュレータに接続しています…</div>;
  const modal = state.modals[userId];

  return (
    <div className={`app${showLogs ? " with-logs" : ""}`}>
      <aside className="sidebar">
        <div className="server">disact シミュレータ</div>
        {state.channels.map((channel) => (
          <button
            key={channel.id}
            type="button"
            className={channel.id === channelId ? "channel active" : "channel"}
            onClick={() => setChannelId(channel.id)}
          >
            # {channel.name}
          </button>
        ))}
        <div className="user-switcher">
          操作するユーザー
          <select value={userId} onChange={(event) => setUserId(event.target.value)}>
            {state.users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.globalName}（@{user.username}）
              </option>
            ))}
          </select>
        </div>
        <div className="bot-info">
          <div>送信先: {state.botUrl}</div>
          <div className="key">公開鍵: {state.publicKey}</div>
          <button type="button" className="button secondary" onClick={() => setShowLogs(!showLogs)}>
            ログを{showLogs ? "隠す" : "表示"}
          </button>
          <button type="button" className="button danger" onClick={() => post({ kind: "reset" })}>
            メッセージを消去
          </button>
        </div>
      </aside>
      <main className="channel-view">
        <div className="messages" ref={messagesRef}>
          {visible.map((message) => (
            <MessageView key={message.id} message={message} state={state} userId={userId} />
          ))}
        </div>
        <CommandBar
          state={state}
          onRun={(name) => post({ kind: "command", userId, channelId, name })}
        />
      </main>
      {showLogs ? <LogPanel state={state} /> : null}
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
  );
};
