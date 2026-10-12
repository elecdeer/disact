/**
 * 最初の応答の後も続く処理を追跡する。
 * Workers の ExecutionContext.waitUntil が無い環境（常駐サーバーなど）で使う。
 */
export interface BackgroundTasks {
  /** 処理を登録する。DispatchOptions.waitUntil にそのまま渡せる */
  readonly waitUntil: (promise: Promise<unknown>) => void;
  /** 登録済みの処理がすべて終わるのを待つ（終了処理やテストで使う） */
  readonly drain: () => Promise<void>;
}

/**
 * BackgroundTasks を作る。登録した処理の失敗は onError に渡す。
 */
export const createBackgroundTasks = (
  onError: (error: unknown) => void = (error) => console.error(error),
): BackgroundTasks => {
  const pending = new Set<Promise<unknown>>();
  return {
    waitUntil: (promise) => {
      const tracked = promise.catch(onError).finally(() => pending.delete(tracked));
      pending.add(tracked);
    },
    drain: async () => {
      while (pending.size > 0) {
        await Promise.all(pending);
      }
    },
  };
};
