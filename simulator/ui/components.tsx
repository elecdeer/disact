import { type ReactNode, useState } from "react";
import type { SimState } from "../src/shared/types.ts";
import { renderMarkdown } from "./markdown.ts";

/** コンポーネントの JSON（Discord の形そのまま） */
type Json = Record<string, unknown>;

/** ボタンやセレクトメニューを操作したときに呼ぶ */
export type Interact = (
  customId: string,
  componentType: number,
  values?: readonly string[],
) => void;

const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const BUTTON_CLASSES: Readonly<Record<number, string>> = {
  1: "primary",
  2: "secondary",
  3: "success",
  4: "danger",
  5: "secondary",
  6: "primary",
};

/**
 * 絵文字の表示。カスタム絵文字は名前だけを出す。
 */
const emojiOf = (value: unknown): string => {
  if (!isJson(value)) return "";
  const name = str(value.name) ?? "";
  return value.id === undefined || value.id === null ? name : `:${name}:`;
};

/**
 * Markdown のテキスト。
 */
export const Markdown = (props: { source: string; state: SimState }): ReactNode => (
  // renderMarkdown は先に HTML をエスケープしてから書式を当てる
  <div
    className="markdown"
    dangerouslySetInnerHTML={{ __html: renderMarkdown(props.source, props.state) }}
  />
);

/**
 * セレクトメニュー。複数選べるものは、選んでから「決定」で送る。
 */
const Select = (props: { component: Json; state: SimState; interact: Interact }): ReactNode => {
  const { component, state } = props;
  const type = typeof component.type === "number" ? component.type : 3;
  const max = typeof component.max_values === "number" ? component.max_values : 1;
  const options: { value: string; label: string; selected: boolean }[] =
    type === 3
      ? list(component.options)
          .filter(isJson)
          .map((option) => ({
            value: str(option.value) ?? "",
            label: `${emojiOf(option.emoji)} ${str(option.label) ?? ""}`.trim(),
            selected: option.default === true,
          }))
      : [
          ...(type === 5 || type === 7
            ? state.users.map((user) => ({
                value: user.id,
                label: `@${user.globalName}`,
                selected: false,
              }))
            : []),
          ...(type === 6 || type === 7
            ? state.roles.map((role) => ({
                value: role.id,
                label: `@${role.name}`,
                selected: false,
              }))
            : []),
          ...(type === 8
            ? state.channels.map((channel) => ({
                value: channel.id,
                label: `#${channel.name}`,
                selected: false,
              }))
            : []),
        ];
  const defaults = new Set([
    ...options.filter((option) => option.selected).map((option) => option.value),
    ...list(component.default_values)
      .filter(isJson)
      .map((value) => str(value.id) ?? ""),
  ]);
  const [selected, setSelected] = useState<string[]>([...defaults]);
  const customId = str(component.custom_id) ?? "";
  const disabled = component.disabled === true;
  const placeholder = str(component.placeholder) ?? "選択してください";

  if (max <= 1) {
    return (
      <select
        className="select"
        disabled={disabled}
        value={[...defaults][0] ?? ""}
        onChange={(event) => props.interact(customId, type, [event.target.value])}
      >
        <option value="" disabled>
          {placeholder}
        </option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <div className="multi-select">
      <div className="placeholder">
        {placeholder}（最大 {max} 個）
      </div>
      {options.map((option) => (
        <label key={option.value}>
          <input
            type="checkbox"
            disabled={disabled}
            checked={selected.includes(option.value)}
            onChange={(event) =>
              setSelected((current) =>
                event.target.checked
                  ? [...current, option.value].slice(-max)
                  : current.filter((value) => value !== option.value),
              )
            }
          />
          {option.label}
        </label>
      ))}
      <button
        type="button"
        className="button primary"
        disabled={disabled}
        onClick={() => props.interact(customId, type, selected)}
      >
        決定
      </button>
    </div>
  );
};

/**
 * コンポーネントの JSON を描画する。
 */
export const ComponentView = (props: {
  component: unknown;
  state: SimState;
  interact: Interact;
}): ReactNode => {
  const { component, state, interact } = props;
  if (!isJson(component)) return null;
  const children = (items: unknown) =>
    list(items).map((child, index) => (
      // コンポーネントの JSON には安定した ID が無いので、位置を key にする
      <ComponentView key={index} component={child} state={state} interact={interact} />
    ));

  switch (component.type) {
    case 1:
      return <div className="action-row">{children(component.components)}</div>;
    case 2: {
      const style = typeof component.style === "number" ? component.style : 2;
      const label = `${emojiOf(component.emoji)} ${str(component.label) ?? ""}`.trim();
      if (style === 5) {
        return (
          <a
            className="button secondary"
            href={str(component.url)}
            target="_blank"
            rel="noreferrer"
          >
            {label} ↗
          </a>
        );
      }
      return (
        <button
          type="button"
          className={`button ${BUTTON_CLASSES[style] ?? "secondary"}`}
          disabled={component.disabled === true}
          onClick={() => interact(str(component.custom_id) ?? "", 2)}
        >
          {label}
        </button>
      );
    }
    case 3:
    case 5:
    case 6:
    case 7:
    case 8:
      return <Select component={component} state={state} interact={interact} />;
    case 9:
      return (
        <div className="section">
          <div className="section-body">{children(component.components)}</div>
          <div className="section-accessory">
            <ComponentView component={component.accessory} state={state} interact={interact} />
          </div>
        </div>
      );
    case 10:
      return <Markdown source={str(component.content) ?? ""} state={state} />;
    case 11:
      return (
        <img
          className="thumbnail"
          src={str(isJson(component.media) ? component.media.url : undefined)}
          alt={str(component.description) ?? ""}
        />
      );
    case 12:
      return (
        <div className="gallery">
          {list(component.items)
            .filter(isJson)
            .map((item, index) => (
              <img
                key={index}
                src={str(isJson(item.media) ? item.media.url : undefined)}
                alt={str(item.description) ?? ""}
              />
            ))}
        </div>
      );
    case 13:
      return (
        <div className="file">
          📎 {str(isJson(component.file) ? component.file.url : undefined)}
        </div>
      );
    case 14:
      return <hr className={component.divider === false ? "separator hidden" : "separator"} />;
    case 17: {
      const color = typeof component.accent_color === "number" ? component.accent_color : undefined;
      return (
        <div
          className="container"
          style={{
            borderLeftColor:
              color === undefined ? undefined : `#${color.toString(16).padStart(6, "0")}`,
          }}
        >
          {children(component.components)}
        </div>
      );
    }
    default:
      return <div className="unknown">未対応のコンポーネント（type {String(component.type)}）</div>;
  }
};
