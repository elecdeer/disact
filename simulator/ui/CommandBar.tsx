import { type ReactNode, useState } from "react";
import type { SimState } from "../src/shared/types.ts";
import { matchCommands, moveIndex } from "./command-input.ts";

/**
 * スラッシュコマンドの入力欄。
 * ↑↓ で候補を選び、Tab で補完し、Enter で選んでいる候補を実行し、Esc で候補を閉じる。
 */
export const CommandBar = (props: {
  state: SimState;
  onRun: (name: string) => void;
}): ReactNode => {
  const [input, setInput] = useState("");
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const matches = matchCommands(props.state.commands, input);
  const listOpen = !dismissed && matches.length > 0;
  const selected = matches[Math.min(active, matches.length - 1)];

  const change = (value: string) => {
    setInput(value);
    setActive(0);
    setDismissed(false);
  };
  const run = (name: string) => {
    props.onRun(name);
    change("");
  };

  return (
    <div className="relative px-4 pb-6">
      {listOpen ? (
        <div
          id="command-list"
          role="listbox"
          className="absolute right-4 bottom-full left-4 flex flex-col rounded-lg bg-surface-dark p-2 shadow-xl"
        >
          <div className="px-2 pb-1 text-[11px] font-semibold text-muted">
            ↑↓ で選択・Tab で補完・Enter で実行・Esc で閉じる
          </div>
          {matches.map((command) => (
            <button
              key={command.id}
              id={`command-${command.id}`}
              type="button"
              role="option"
              aria-selected={command === selected}
              className={`cursor-pointer rounded px-2 py-2 text-left text-sm text-muted ${command === selected ? "bg-secondary/70" : ""}`}
              onMouseEnter={() => setActive(matches.indexOf(command))}
              // 入力欄のフォーカスを外さない
              onMouseDown={(event) => event.preventDefault()}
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
        role="combobox"
        aria-expanded={listOpen}
        aria-controls="command-list"
        aria-activedescendant={
          listOpen && selected !== undefined ? `command-${selected.id}` : undefined
        }
        placeholder={
          props.state.commands.length === 0
            ? "コマンドが登録されていません（Bot の登録スクリプトを実行してください）"
            : "/ でコマンドを入力"
        }
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!listOpen) return;
            event.preventDefault();
            setActive(moveIndex(active, event.key === "ArrowDown" ? 1 : -1, matches.length));
          } else if (event.key === "Tab") {
            if (!listOpen || selected === undefined) return;
            event.preventDefault();
            setInput(`/${selected.name}`);
          } else if (event.key === "Escape") {
            setDismissed(true);
          } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            if (selected !== undefined) run(selected.name);
          }
        }}
      />
    </div>
  );
};
