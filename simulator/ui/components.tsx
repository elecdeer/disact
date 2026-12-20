import { type MouseEvent, type ReactNode, useState } from "react";
import type { SimState } from "../src/shared/types.ts";
import { useInspect } from "./inspector.tsx";
import { LoadingDots, usePending, usePendingAny } from "./pending.tsx";
import { SelectMenu, type SelectMenuOption } from "./SelectMenu.tsx";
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

/**
 * セレクトメニューの JSON を描画する。
 */
const Select = (props: { component: Json; state: SimState; interact: Interact }): ReactNode => {
  const { component, state } = props;
  const type = typeof component.type === "number" ? component.type : 3;
  const options: SelectMenuOption[] =
    type === 3
      ? list(component.options)
          .filter(isJson)
          .map((option) => ({
            value: str(option.value) ?? "",
            label: str(option.label) ?? "",
            description: str(option.description),
            emoji: emojiOf(option.emoji) || undefined,
          }))
      : [
          ...(type === 5 || type === 7
            ? state.users.map((user) => ({
                value: user.id,
                label: user.globalName,
                description: `@${user.username}`,
                emoji: "👤",
              }))
            : []),
          ...(type === 6 || type === 7
            ? state.roles.map((role) => ({ value: role.id, label: role.name, emoji: "🛡️" }))
            : []),
          ...(type === 8
            ? state.channels.map((channel) => ({
                value: channel.id,
                label: channel.name,
                emoji: "#",
              }))
            : []),
        ];
  const defaults = [
    ...list(component.options)
      .filter(isJson)
      .filter((option) => option.default === true)
      .map((option) => str(option.value) ?? ""),
    ...list(component.default_values)
      .filter(isJson)
      .map((value) => str(value.id) ?? ""),
  ];
  const customId = str(component.custom_id) ?? "";
  const onContextMenu = useInspectOnContextMenu(customId);
  const pending = usePending(customId);
  return (
    <SelectMenu
      pending={pending}
      options={options}
      placeholder={str(component.placeholder) ?? "選択してください"}
      minValues={typeof component.min_values === "number" ? component.min_values : 1}
      maxValues={typeof component.max_values === "number" ? component.max_values : 1}
      disabled={component.disabled === true}
      defaultValues={defaults}
      title="右クリックで custom_id を解読"
      onContextMenu={onContextMenu}
      onSelect={(values) => props.interact(customId, type, values)}
    />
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
  const pending = usePending(customId);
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
      className={`${buttonClass(BUTTON_STYLES[style] ?? "secondary")} relative`}
      disabled={component.disabled === true || pending}
      aria-busy={pending}
      title="右クリックで custom_id を解読"
      onContextMenu={onContextMenu}
      onClick={() => props.interact(customId ?? "", 2)}
    >
      {/* 待っている間もボタンの幅が変わらないよう、ラベルは見えなくするだけにする */}
      <span className={pending ? "invisible" : undefined}>{label}</span>
      {pending ? <LoadingDots className="absolute inset-0 justify-center" /> : null}
    </button>
  );
};

/**
 * OverflowMenu の項目。
 */
const MenuItem = (props: { item: Json; interact: Interact; close: () => void }): ReactNode => {
  const { item } = props;
  const label = `${emojiOf(item.emoji)} ${str(item.label) ?? ""}`.trim();
  const description = str(item.description);
  const customId = str(item.custom_id);
  const onContextMenu = useInspectOnContextMenu(customId);
  const className = `flex w-full flex-col items-start rounded px-2 py-1 text-left text-sm hover:bg-surface-darker disabled:cursor-not-allowed disabled:opacity-50 ${item.style === 2 ? "text-danger" : "text-fg"}`;
  const content = (
    <>
      <span>
        {label}
        {item.style === 3 ? " ↗" : ""}
      </span>
      {description === undefined ? null : <span className="text-xs text-muted">{description}</span>}
    </>
  );
  if (item.style === 3) {
    return (
      <a
        className={`${className} no-underline`}
        href={str(item.url)}
        target="_blank"
        rel="noreferrer"
      >
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      className={className}
      disabled={item.disabled === true}
      title="右クリックで custom_id を解読"
      onContextMenu={onContextMenu}
      onClick={() => {
        props.close();
        props.interact(customId ?? "", 26);
      }}
    >
      {content}
    </button>
  );
};

/**
 * 押すと項目の一覧を開くボタン。
 */
const OverflowMenu = (props: { component: Json; interact: Interact }): ReactNode => {
  const [open, setOpen] = useState(false);
  const groups = list(props.component.groups).filter(isJson);
  const customIds = groups.flatMap((group) =>
    list(group.components)
      .filter(isJson)
      .flatMap((item) => (typeof item.custom_id === "string" ? [item.custom_id] : [])),
  );
  // 項目のどれかの応答を待っている間は、ボタンを待ち状態にする
  const pending = usePendingAny(customIds);
  return (
    <div className="relative inline-block">
      <button
        type="button"
        className={`${buttonClass("secondary")} relative px-3`}
        aria-expanded={open}
        aria-busy={pending}
        disabled={pending}
        onClick={() => setOpen((current) => !current)}
      >
        <span className={pending ? "invisible" : undefined}>⋯</span>
        {pending ? <LoadingDots className="absolute inset-0 justify-center" /> : null}
      </button>
      {open ? (
        <div className="absolute right-0 z-10 mt-1 flex min-w-48 flex-col gap-1 rounded-md border border-surface-darker bg-surface-dark p-1 shadow-lg">
          {groups.map((group, index) => (
            // グループの JSON には安定した ID が無いので、位置を key にする
            <div key={index} className="flex flex-col">
              {index > 0 ? <hr className="my-1 border-surface-darker" /> : null}
              {str(group.label) === undefined ? null : (
                <div className="px-2 py-0.5 text-xs font-semibold text-muted">
                  {str(group.label)}
                </div>
              )}
              {list(group.components)
                .filter(isJson)
                .map((item, itemIndex) => (
                  <MenuItem
                    key={itemIndex}
                    item={item}
                    interact={props.interact}
                    close={() => setOpen(false)}
                  />
                ))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};

/** Thumbnail の size ごとの大きさ。Responsive は狭い画面で一段小さくする */
const THUMBNAIL_SIZES: Readonly<Record<number, string>> = {
  0: "size-16 sm:size-20",
  1: "size-20",
  2: "size-12 sm:size-16",
  3: "size-16",
  4: "size-12",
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
          className={`${THUMBNAIL_SIZES[typeof component.size === "number" ? component.size : 0] ?? THUMBNAIL_SIZES[0]} rounded object-cover`}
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
    case 13: {
      const url = str(isJson(component.file) ? component.file.url : undefined) ?? "";
      // シミュレータが配信する添付ファイルの URL は /attachments/<id>/<ファイル名>。参照のままなら（添付が無い）そのまま出す
      const name = url.startsWith("attachment://")
        ? url
        : decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
      return (
        <div className="rounded bg-surface-dark p-2">
          📎{" "}
          {url.startsWith("attachment://") ? (
            <span className="text-danger">{name}（添付ファイルがありません）</span>
          ) : (
            <a className="text-[#00a8fc] hover:underline" href={url} download={name}>
              {name}
            </a>
          )}
        </div>
      );
    }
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
    case 24:
      return (
        <div className="my-1 flex flex-col divide-y divide-surface-darker rounded-lg border border-surface-darker/60">
          {list(component.items)
            .filter(isJson)
            .map((item, index) => (
              <details key={index} className="group px-3 py-2" open={item.expanded === true}>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                  <span className="flex flex-col">
                    <span className="font-semibold">{str(item.label) ?? ""}</span>
                    {str(item.description) === undefined ? null : (
                      <span className="text-xs text-muted">{str(item.description)}</span>
                    )}
                  </span>
                  <span className="text-muted transition-transform group-open:rotate-180">▾</span>
                </summary>
                <div className="mt-2 flex flex-col gap-2">{children(item.components)}</div>
              </details>
            ))}
        </div>
      );
    case 25:
      return <OverflowMenu component={component} interact={interact} />;
    default:
      return (
        <div className="text-xs text-danger">
          未対応のコンポーネント（type {String(component.type)}）
        </div>
      );
  }
};
