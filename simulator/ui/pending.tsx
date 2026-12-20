import { createContext, type ReactNode, useContext } from "react";

/** このメッセージで、Bot の応答を待っている部品の custom_id */
const PendingContext = createContext<ReadonlySet<string>>(new Set());

export const PendingProvider = PendingContext.Provider;

/**
 * 部品が Bot の応答を待っているか。
 */
export const usePending = (customId: string | undefined): boolean => {
  const pending = useContext(PendingContext);
  return customId !== undefined && pending.has(customId);
};

/**
 * 部品のどれかが Bot の応答を待っているか（OverflowMenu の項目など）。
 */
export const usePendingAny = (customIds: readonly string[]): boolean => {
  const pending = useContext(PendingContext);
  return customIds.some((customId) => pending.has(customId));
};

/**
 * Discord の読み込み中の表示（3 つの点が順に光る）。
 */
export const LoadingDots = (props: { className?: string }): ReactNode => (
  <span
    className={`inline-flex items-center gap-1 ${props.className ?? ""}`}
    role="status"
    aria-label="読み込み中"
  >
    {[0, 150, 300].map((delay) => (
      <span
        key={delay}
        className="size-1.5 animate-pulse rounded-full bg-current"
        style={{ animationDelay: `${delay}ms` }}
      />
    ))}
  </span>
);
