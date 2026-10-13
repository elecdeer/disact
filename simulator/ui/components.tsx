import { type MouseEvent, type ReactNode, useState } from "react";
import type { SimState } from "../src/shared/types.ts";
import { useInspect } from "./inspector.tsx";
import { Markdown } from "./markdown.tsx";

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

export type ButtonVariant = "primary" | "secondary" | "success" | "danger";

const BUTTON_VARIANTS: Readonly<Record<ButtonVariant, string>> = {
  primary: "bg-primary hover:bg-primary/85",
  secondary: "bg-secondary hover:bg-secondary/85",
  success: "bg-success hover:bg-success/85",
  danger: "bg-danger hover:bg-danger/85",
};

/**
 * Discord のボタンの見た目のクラス。
 */
export const buttonClass = (variant: ButtonVariant): string =>
  `inline-flex min-h-8 items-center gap-1 rounded-sm px-4 py-0.5 text-sm font-medium text-white no-underline transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON_VARIANTS[variant]}`;

const BUTTON_STYLES: Readonly<Record<number, ButtonVariant>> = {
  1: "primary",
  2: "secondary",
  3: "success",
  4: "danger",
  5: "secondary",
  6: "primary",
};

/**
 * 右クリックで custom_id を解読パネルに開くハンドラを作る。
 */
const useInspectOnContextMenu = (customId: string | undefined) => {
  const inspect = useInspect();
  return (event: MouseEvent) => {
    if (customId === undefined) return;
    event.preventDefault();
    inspect(customId);
  };
};

/**
 * 絵文字の表示。カスタム絵文字は名前だけを出す。
 */
const emojiOf = (value: unknown): string => {
  if (!isJson(value)) return "";
  const name = str(value.name) ?? "";
  return value.id === undefined || value.id === null ? name : `:${name}:`;
};

const SELECT_CLASS =
  "w-full max-w-[400px] rounded border border-surface-darker bg-surface-darker p-2 text-sm text-fg disabled:opacity-50";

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
  const onContextMenu = useInspectOnContextMenu(customId);
  const disabled = component.disabled === true;
  const placeholder = str(component.placeholder) ?? "選択してください";

  if (max <= 1) {
    return (
      <select
        className={SELECT_CLASS}
        disabled={disabled}
        value={[...defaults][0] ?? ""}
        title="右クリックで custom_id を解読"
        onContextMenu={onContextMenu}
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
    <div
      className={`${SELECT_CLASS} flex flex-col gap-1`}
      title="右クリックで custom_id を解読"
      onContextMenu={onContextMenu}
    >
      <div className="text-muted">
        {placeholder}（最大 {max} 個）
      </div>
      {options.map((option) => (
        <label key={option.value} className="flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-primary"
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
        className={`${buttonClass("primary")} self-start`}
        disabled={disabled}
        onClick={() => props.interact(customId, type, selected)}
      >
        決定
      </button>
    </div>
  );
};

/**
 * ボタン。
 */
const Button = (props: { component: Json; interact: Interact }): ReactNode => {
  const { component } = props;
  const style = typeof component.style === "number" ? component.style : 2;
  const label = `${emojiOf(component.emoji)} ${str(component.label) ?? ""}`.trim();
  const customId = str(component.custom_id);
  const onContextMenu = useInspectOnContextMenu(customId);
  if (style === 5) {
    return (
      <a
        className={buttonClass("secondary")}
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
      className={buttonClass(BUTTON_STYLES[style] ?? "secondary")}
      disabled={component.disabled === true}
      title="右クリックで custom_id を解読"
      onContextMenu={onContextMenu}
      onClick={() => props.interact(customId ?? "", 2)}
    >
      {label}
    </button>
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
      return <div className="my-1 flex flex-wrap gap-2">{children(component.components)}</div>;
    case 2:
      return <Button component={component} interact={interact} />;
    case 3:
    case 5:
    case 6:
    case 7:
    case 8:
      return <Select component={component} state={state} interact={interact} />;
    case 9:
      return (
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1">{children(component.components)}</div>
          <div className="shrink-0">
            <ComponentView component={component.accessory} state={state} interact={interact} />
          </div>
        </div>
      );
    case 10:
      return <Markdown source={str(component.content) ?? ""} state={state} />;
    case 11:
      return (
        <img
          className="size-20 rounded object-cover"
          src={str(isJson(component.media) ? component.media.url : undefined)}
          alt={str(component.description) ?? ""}
        />
      );
    case 12:
      return (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-1">
          {list(component.items)
            .filter(isJson)
            .map((item, index) => (
              <img
                key={index}
                className="w-full rounded"
                src={str(isJson(item.media) ? item.media.url : undefined)}
                alt={str(item.description) ?? ""}
              />
            ))}
        </div>
      );
    case 13:
      return (
        <div className="rounded bg-surface-dark p-2">
          📎 {str(isJson(component.file) ? component.file.url : undefined)}
        </div>
      );
    case 14:
      return (
        <hr
          className={`w-full border-t ${component.divider === false ? "border-transparent" : "border-secondary"} ${component.spacing === 2 ? "my-3" : "my-1"}`}
        />
      );
    case 17: {
      const color = typeof component.accent_color === "number" ? component.accent_color : undefined;
      return (
        <div
          className="my-1 flex flex-col gap-2 rounded-lg border border-l-4 border-surface-darker/60 border-l-secondary bg-surface-dark px-4 py-3"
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
      return (
        <div className="text-xs text-danger">
          未対応のコンポーネント（type {String(component.type)}）
        </div>
      );
  }
};
