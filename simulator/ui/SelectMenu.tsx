import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { LoadingDots } from "./pending.tsx";

/** セレクトメニューの選択肢 */
export interface SelectMenuOption {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  /** 絵文字（Unicode の絵文字か、カスタム絵文字の :name:） */
  readonly emoji?: string;
}

/** 一覧の高さの上限 */
const LIST_MAX_HEIGHT = 288;

/**
 * 一覧を出す位置。メッセージ欄のスクロールで切れないよう画面に固定し、下に入らなければ上に開く。
 */
const listPosition = (anchor: DOMRect): CSSProperties => {
  const below = window.innerHeight - anchor.bottom;
  const openUp = below < LIST_MAX_HEIGHT && anchor.top > below;
  return {
    left: anchor.left,
    width: anchor.width,
    maxHeight: Math.min(LIST_MAX_HEIGHT, (openUp ? anchor.top : below) - 8),
    ...(openUp ? { bottom: window.innerHeight - anchor.top + 2 } : { top: anchor.bottom + 2 }),
  };
};

/**
 * Discord のセレクトメニュー。押すと選択肢の一覧を開く。
 * 1 つだけ選ぶものは選んだ時点で、複数選べるものは一覧を閉じた時点で onSelect を呼ぶ（Discord と同じ）。
 */
export const SelectMenu = (props: {
  options: readonly SelectMenuOption[];
  placeholder: string;
  minValues: number;
  maxValues: number;
  disabled: boolean;
  /** Bot の応答を待っている間は、読み込み中にして操作させない */
  pending: boolean;
  defaultValues: readonly string[];
  title?: string;
  onSelect: (values: readonly string[]) => void;
  onContextMenu?: (event: MouseEvent) => void;
}): ReactNode => {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>();
  const [selected, setSelected] = useState<readonly string[]>(props.defaultValues);
  const committed = useRef<readonly string[]>(props.defaultValues);
  const rootRef = useRef<HTMLDivElement>(null);
  const multiple = props.maxValues > 1;

  /**
   * 一覧を閉じる。複数選ぶもので選択が変わっていれば送る。
   */
  const close = (values: readonly string[]) => {
    setOpen(false);
    const changed =
      values.length !== committed.current.length ||
      values.some((value) => !committed.current.includes(value));
    if (multiple && changed && values.length >= props.minValues) {
      committed.current = values;
      props.onSelect(values);
    }
  };

  // 一覧の外を押すか Escape で閉じる
  const closeRef = useRef(close);
  closeRef.current = close;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target) !== true) {
        closeRef.current(selectedRef.current);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current(selectedRef.current);
    };
    // 一覧は画面に固定して出すので、スクロールしたら閉じる（一覧の中のスクロールは除く）
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target) !== true) {
        closeRef.current(selectedRef.current);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  const choose = (value: string) => {
    if (!multiple) {
      setSelected([value]);
      setOpen(false);
      committed.current = [value];
      props.onSelect([value]);
      return;
    }
    setSelected((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : current.length >= props.maxValues
          ? current
          : [...current, value],
    );
  };

  const chosen = props.options.filter((option) => selected.includes(option.value));
  return (
    <div ref={rootRef} className="relative my-1 w-full max-w-[400px]" title={props.title}>
      <button
        type="button"
        className={`flex min-h-10 w-full items-center gap-2 rounded border bg-surface-darker px-3 py-2 text-left text-sm transition-colors ${open ? "border-primary" : "border-surface-darker hover:border-black"} ${props.disabled ? "cursor-not-allowed opacity-50" : props.pending ? "cursor-wait" : "cursor-pointer"}`}
        disabled={props.disabled || props.pending}
        aria-busy={props.pending}
        aria-haspopup="listbox"
        aria-expanded={open}
        onContextMenu={props.onContextMenu}
        onClick={(event) => {
          if (open) {
            close(selected);
            return;
          }
          setPosition(listPosition(event.currentTarget.getBoundingClientRect()));
          setOpen(true);
        }}
      >
        <span className="flex min-w-0 flex-1 flex-wrap gap-1">
          {chosen.length === 0 ? (
            <span className="text-muted">{props.placeholder}</span>
          ) : multiple ? (
            chosen.map((option) => (
              <span key={option.value} className="rounded bg-secondary px-1.5 text-xs leading-5">
                {option.emoji === undefined ? null : `${option.emoji} `}
                {option.label}
              </span>
            ))
          ) : (
            <span className="truncate">
              {chosen[0]?.emoji === undefined ? null : `${chosen[0].emoji} `}
              {chosen[0]?.label}
            </span>
          )}
        </span>
        {props.pending ? (
          <LoadingDots className="text-muted" />
        ) : (
          <span className={`text-muted transition-transform ${open ? "rotate-180" : ""}`}>⌄</span>
        )}
      </button>
      {open ? (
        <div
          role="listbox"
          aria-multiselectable={multiple}
          className="fixed z-40 overflow-y-auto rounded border border-black/40 bg-surface-dark py-1 shadow-xl"
          style={position}
        >
          {props.options.length === 0 ? (
            <div className="px-3 py-2 text-sm text-muted">選択肢がありません</div>
          ) : null}
          {props.options.map((option) => {
            const isSelected = selected.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm hover:bg-secondary/50 ${isSelected ? "bg-secondary/30" : ""}`}
                onClick={() => choose(option.value)}
              >
                {option.emoji === undefined ? null : (
                  <span className="w-5 shrink-0 text-center">{option.emoji}</span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{option.label}</span>
                  {option.description === undefined ? null : (
                    <span className="block truncate text-xs text-muted">{option.description}</span>
                  )}
                </span>
                {multiple ? (
                  <span
                    className={`flex size-5 shrink-0 items-center justify-center rounded border text-xs ${isSelected ? "border-primary bg-primary text-white" : "border-muted"}`}
                  >
                    {isSelected ? "✓" : null}
                  </span>
                ) : isSelected ? (
                  <span className="text-primary">✓</span>
                ) : null}
              </button>
            );
          })}
          {multiple ? (
            <div className="border-t border-black/20 px-3 pt-1.5 pb-1 text-xs text-muted">
              {props.minValues === props.maxValues
                ? `${props.maxValues} 個選んでください`
                : `${props.minValues}〜${props.maxValues} 個選べます`}
              （閉じると送信します）
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
