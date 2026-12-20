import { type CSSProperties, type ReactNode, useState } from "react";
import type { SimModal, SimModalValue, SimState } from "../src/shared/types.ts";
import { buttonClass } from "./components.tsx";
import { useInspect } from "./inspector.tsx";
import { LoadingDots } from "./pending.tsx";
import { Markdown } from "./markdown.tsx";

type Json = Record<string, unknown>;

const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const INPUT_CLASS =
  "rounded border border-surface-darker bg-surface-darker p-2 text-fg outline-none focus:border-primary";

/** 選択肢の JSON（StringSelect・RadioGroup・CheckboxGroup） */
const optionsOf = (component: Json) =>
  list(component.options)
    .filter(isJson)
    .map((option) => ({
      value: str(option.value) ?? "",
      label: str(option.label) ?? "",
      description: str(option.description),
      selected: option.default === true,
    }));

/**
 * RGB の整数を #rrggbb にする。
 */
const toHexColor = (value: number): string => `#${value.toString(16).padStart(6, "0")}`;

/**
 * 入力欄の初期値を、modal の JSON から作る。
 */
const initialValue = (component: Json): SimModalValue => {
  switch (component.type) {
    case 4:
      return str(component.value) ?? "";
    case 21:
      return optionsOf(component).find((option) => option.selected)?.value;
    case 23:
      return component.default === true;
    case 28:
      return typeof component.default === "number" ? component.default : undefined;
    case 3:
    case 22:
      return optionsOf(component)
        .filter((option) => option.selected)
        .map((option) => option.value);
    default:
      return list(component.default_values)
        .filter(isJson)
        .map((value) => str(value.id) ?? "");
  }
};

/**
 * Label で包まれた入力欄を描画する。
 */
const Field = (props: {
  component: Json;
  value: SimModalValue;
  onChange: (value: SimModalValue) => void;
  state: SimState;
}): ReactNode => {
  const { component, value, onChange, state } = props;
  const values = Array.isArray(value) ? value : [];
  const toggle = (item: string, checked: boolean, max: number) =>
    onChange(
      checked ? [...values, item].slice(-max) : values.filter((current) => current !== item),
    );
  const max = typeof component.max_values === "number" ? component.max_values : 1;

  switch (component.type) {
    case 4:
      return component.style === 2 ? (
        <textarea
          className={`${INPUT_CLASS} min-h-24 resize-y`}
          value={typeof value === "string" ? value : ""}
          placeholder={str(component.placeholder)}
          maxLength={typeof component.max_length === "number" ? component.max_length : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          className={INPUT_CLASS}
          value={typeof value === "string" ? value : ""}
          placeholder={str(component.placeholder)}
          maxLength={typeof component.max_length === "number" ? component.max_length : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case 21:
      return (
        <div className="flex flex-col gap-1">
          {optionsOf(component).map((option) => (
            <label key={option.value} className="flex items-center gap-2">
              <input
                type="radio"
                className="accent-primary"
                checked={value === option.value}
                onChange={() => onChange(option.value)}
              />
              {option.label}
            </label>
          ))}
        </div>
      );
    case 23:
      return (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-primary"
            checked={value === true}
            onChange={(event) => onChange(event.target.checked)}
          />
          はい
        </label>
      );
    case 28:
      return (
        <div className="flex items-center gap-2">
          <input
            type="color"
            className="h-8 w-12 cursor-pointer rounded border border-surface-darker bg-surface-darker"
            value={typeof value === "number" ? toHexColor(value) : "#000000"}
            onChange={(event) => onChange(Number.parseInt(event.target.value.slice(1), 16))}
          />
          <span className="font-mono text-xs text-muted">
            {typeof value === "number" ? toHexColor(value) : "未選択"}
          </span>
          {typeof value === "number" && component.required === false ? (
            <button
              type="button"
              className="text-xs text-muted hover:underline"
              onClick={() => onChange(undefined)}
            >
              クリア
            </button>
          ) : null}
        </div>
      );
    case 19:
      return (
        <div className="text-xs text-muted">
          ファイルのアップロードはシミュレータでは未対応です（空で送信します）
        </div>
      );
    default: {
      const options =
        component.type === 3 || component.type === 22
          ? optionsOf(component)
          : [
              ...(component.type === 5 || component.type === 7
                ? state.users.map((user) => ({ value: user.id, label: `@${user.globalName}` }))
                : []),
              ...(component.type === 6 || component.type === 7
                ? state.roles.map((role) => ({ value: role.id, label: `@${role.name}` }))
                : []),
              ...(component.type === 8
                ? state.channels.map((channel) => ({
                    value: channel.id,
                    label: `#${channel.name}`,
                  }))
                : []),
            ];
      const limit = component.type === 22 ? Math.max(max, options.length) : max;
      return (
        <div className="flex flex-col gap-1">
          {options.map((option) => (
            <label key={option.value} className="flex items-center gap-2">
              <input
                type="checkbox"
                className="accent-primary"
                checked={values.includes(option.value)}
                onChange={(event) => toggle(option.value, event.target.checked, limit)}
              />
              {option.label}
            </label>
          ))}
        </div>
      );
    }
  }
};

/**
 * modal のダイアログ。送信すると値を Bot に送る。
 */
export const ModalDialog = (props: {
  modal: SimModal;
  state: SimState;
  onSubmit: (values: Readonly<Record<string, SimModalValue>>) => void;
  onClose: () => void;
  /** 背景で覆う範囲。右のパネルを modal の表示中も使えるよう、パネルの分を空ける */
  backdropStyle?: CSSProperties;
}): ReactNode => {
  const inspect = useInspect();
  // 送信して Bot の応答を待っている間は、入力も操作もさせない（Discord と同じ）
  const submitting = props.modal.submitting;
  const fields = props.modal.components
    .filter(isJson)
    .flatMap((row) =>
      row.type === 18 && isJson(row.component) ? [{ label: row, component: row.component }] : [],
    );
  const [values, setValues] = useState<Record<string, SimModalValue>>(() =>
    Object.fromEntries(
      fields.map(({ component }) => [str(component.custom_id) ?? "", initialValue(component)]),
    ),
  );

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/70"
      style={props.backdropStyle}
    >
      <form
        className="flex max-h-[90vh] w-[440px] flex-col gap-3 overflow-y-auto rounded-lg bg-surface p-4 shadow-2xl"
        onSubmit={(event) => {
          event.preventDefault();
          if (!submitting) props.onSubmit(values);
        }}
      >
        <div className="flex items-start gap-2">
          <h2 className="m-0 flex-1 text-xl font-semibold">{props.modal.title}</h2>
          <button
            type="button"
            className="cursor-pointer rounded px-1.5 py-0.5 font-mono text-[10px] text-muted hover:bg-secondary/40 hover:text-fg"
            title="この modal の custom_id を解読"
            onClick={() => inspect(props.modal.customId)}
          >
            custom_id
          </button>
        </div>
        <fieldset disabled={submitting} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
          {props.modal.components.filter(isJson).map((row, index) => {
            if (row.type === 10) {
              return <Markdown key={index} source={str(row.content) ?? ""} state={props.state} />;
            }
            if (row.type !== 18 || !isJson(row.component)) return null;
            const component = row.component;
            const customId = str(component.custom_id) ?? "";
            const required = component.required !== false && component.type !== 23;
            return (
              <div key={customId} className="flex flex-col gap-1">
                <div className="text-xs font-bold uppercase">
                  {str(row.label)}
                  {required ? <span className="text-danger"> *</span> : null}
                </div>
                {str(row.description) === undefined ? null : (
                  <div className="text-xs text-muted">{str(row.description)}</div>
                )}
                <Field
                  component={component}
                  value={values[customId]}
                  state={props.state}
                  onChange={(value) => setValues((current) => ({ ...current, [customId]: value }))}
                />
              </div>
            );
          })}
        </fieldset>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className={buttonClass("secondary")}
            disabled={submitting}
            onClick={props.onClose}
          >
            キャンセル
          </button>
          <button
            type="submit"
            className={`${buttonClass("primary")} relative`}
            disabled={submitting}
            aria-busy={submitting}
          >
            <span className={submitting ? "invisible" : undefined}>送信</span>
            {submitting ? <LoadingDots className="absolute inset-0 justify-center" /> : null}
          </button>
        </div>
      </form>
    </div>
  );
};
