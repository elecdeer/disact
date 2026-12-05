import type { SerializedMessage } from "../core/components/message.ts";
import type { RenderedNode, SuspenseNode } from "../core/host.ts";
import type { PendingSuspense, Renderer } from "../core/renderer.ts";

/** Suspense の中身が 1 つできてから、ほかの中身も待ってまとめて編集する時間 */
const STREAM_WINDOW_MS = 200;

/** 今のメッセージの内容（custom_id を比べるのに使う部分だけ） */
export interface CurrentMessage {
  readonly components?: readonly unknown[];
}

/** P は custom_id に入れる payload の型 */
export interface StreamerOptions<P> {
  readonly renderer: Renderer;
  readonly onError: ((error: unknown) => void) | undefined;
  /**
   * 差し替えのために今の state を保存し、custom_id に入れる payload を返す。
   * 別の操作と競合したら undefined を返す（新しい表示を古い表示で上書きしないよう、差し替えをやめる）
   */
  readonly persist: () => Promise<P | undefined>;
  /** 描画結果と payload からメッセージを作る */
  readonly serialize: (tree: readonly RenderedNode[], payload: P) => SerializedMessage;
  /** 差し替えたメッセージを送る */
  readonly deliver: (message: SerializedMessage) => Promise<void>;
  /**
   * 今のメッセージを取得する。指定すると、差し替えの前に別の操作で表示が変わっていないか確かめる。
   * 保存の競合で検出できない storage: "inline" の view で指定する
   */
  readonly fetchCurrent?: () => Promise<CurrentMessage>;
  /**
   * 最初に送る前から表示されている（されうる）メッセージの components。
   * 自分の応答がまだ Discord に反映されていない間は、これが今のメッセージとして返ってくる
   */
  readonly known: readonly (readonly unknown[])[];
}

/**
 * 期限に間に合わなかった Suspense の中身を、できしだいメッセージの編集で差し替える。
 */
export interface Streamer<P> {
  /**
   * 描画結果をメッセージにし、送ったものとして記録する（最初の応答や flush などで使う）。
   * 返したメッセージは呼び出し側が送る
   */
  readonly present: (tree: readonly RenderedNode[], payload: P) => SerializedMessage;
  /**
   * 最後に present した描画結果の、間に合わなかった中身ができしだい差し替える。
   * 失敗しても reject せず onError に渡す（操作の結果は最初の応答で反映済みなので、利用者にエラーとして見せない）
   */
  readonly stream: () => Promise<void>;
}

/**
 * Streamer を作る。
 */
export const createStreamer = <P>(options: StreamerOptions<P>): Streamer<P> => {
  const { renderer } = options;
  let tree: readonly RenderedNode[] = [];
  /** 最後に送ったメッセージに中身が入っている Suspense */
  let shown: ReadonlySet<PendingSuspense> = new Set();
  const guard = createDisplayGuard(options.known);

  const present = (next: readonly RenderedNode[], payload: P): SerializedMessage => {
    const message = options.serialize(next, payload);
    // シリアライズと同期的に記録する（その後にできた中身は、まだ送っていないものとして扱う）
    tree = next;
    shown = settledSuspenses(renderer);
    guard.sent(message.components);
    return message;
  };

  /**
   * 今の state で差し替える。別の操作で表示が変わっていたら false を返す。
   */
  const publish = async (): Promise<boolean> => {
    const { fetchCurrent } = options;
    if (fetchCurrent !== undefined && !(await guard.isUnchanged(fetchCurrent))) return false;
    const payload = await options.persist();
    if (payload === undefined) return false;
    await options.deliver(present(tree, payload));
    return true;
  };

  return {
    present,
    stream: () =>
      streamPending(
        renderer,
        options.onError,
        () => tree,
        () => shown,
        publish,
      ).catch((error: unknown) => options.onError?.(error)),
  };
};

/**
 * 中身の描画が終わっている Suspense を集める。
 */
const settledSuspenses = (renderer: Renderer): ReadonlySet<PendingSuspense> =>
  new Set(renderer.pending().filter((pending) => pending.status().kind === "done"));

/**
 * 送ったメッセージの custom_id を集める。順序は比べないので並べ替える。
 */
const customIdsOf = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(customIdsOf).sort();
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value)
    .flatMap(([key, child]) =>
      key === "custom_id" && typeof child === "string" ? [child] : customIdsOf(child),
    )
    .sort();
};

/**
 * メッセージを、custom_id（state を含む）の並びで表す。
 * components の JSON は Discord が id などを補うので、custom_id だけで比べる。
 */
const displayKeyOf = (components: readonly unknown[]): string => customIdsOf(components).join("\n");

interface DisplayGuard {
  /** 送ったメッセージを記録する */
  readonly sent: (components: readonly unknown[]) => void;
  /**
   * 今のメッセージが、この操作の流れで表示したもの（送ったものか、それ以前のもの）のままか確かめる。
   * 自分の応答や編集が Discord にまだ反映されていない間は、それ以前の表示が返ってくるので、それも許す。
   * 別の操作で変わっていれば、state が違うので custom_id がどれとも一致しない
   */
  readonly isUnchanged: (fetchCurrent: () => Promise<CurrentMessage>) => Promise<boolean>;
}

/**
 * 別の操作で表示が変わっていないかを確かめる DisplayGuard を作る。
 * known には、送る前から表示されている（されうる）メッセージを渡す。
 */
const createDisplayGuard = (known: readonly (readonly unknown[])[]): DisplayGuard => {
  const keys = new Set(known.map(displayKeyOf));
  let last: string | undefined;
  return {
    sent: (components) => {
      last = displayKeyOf(components);
      keys.add(last);
    },
    isUnchanged: async (fetchCurrent) => {
      // 操作できる部品が無ければ、ほかの操作で変わることは無いので取得しない
      if (last === undefined || last === "") return true;
      const current = await fetchCurrent();
      return keys.has(displayKeyOf(current.components ?? []));
    },
  };
};

/**
 * 表示に出ている Suspense を集める。Suspense は中身があれば中身、無ければ fallback をたどる。
 */
const visibleSuspenses = (
  nodes: readonly RenderedNode[],
  found: Set<SuspenseNode> = new Set(),
): Set<SuspenseNode> => {
  for (const node of nodes) {
    if (node.kind === "text") continue;
    if (node.kind === "suspense") {
      found.add(node);
      visibleSuspenses(node.content ?? node.fallback, found);
      continue;
    }
    visibleSuspenses(node.children, found);
    for (const slot of Object.values(node.slots)) visibleSuspenses(slot, found);
  }
  return found;
};

/**
 * 期限に間に合わなかった Suspense の中身ができしだい、publish で送る。
 * 中身が 1 つできたら少し待ち、その間にできたものとまとめて送る。publish が false を返したらやめる。
 * 送ったメッセージに中身が入っているもの（shown）は送らない。publish は送るときに shown を更新する。
 * 中身の描画に失敗したものは onError に渡し、fallback のままにする。
 * 表示に出ていない Suspense（中身ができた Suspense の fallback の中にあるものや、
 * 前の描画で遅れて登録されたもの）は、待たずに無視する。
 */
const streamPending = async (
  renderer: Renderer,
  onError: ((error: unknown) => void) | undefined,
  tree: () => readonly RenderedNode[],
  shown: () => ReadonlySet<PendingSuspense>,
  publish: () => Promise<boolean>,
): Promise<void> => {
  const reported = new Set<PendingSuspense>();
  for (;;) {
    const visible = visibleSuspenses(tree());
    const all = renderer.pending().filter((pending) => visible.has(pending.node));
    for (const pending of all) {
      const status = pending.status();
      if (status.kind === "failed" && !reported.has(pending)) {
        reported.add(pending);
        onError?.(status.error);
      }
    }
    // 中身ができたがまだ送っていないもの。応答から stream を始めるまでの間にできたものも含む
    const ready = all.filter(
      (pending) => pending.status().kind === "done" && !shown().has(pending),
    );
    if (ready.length === 0) {
      const waiting = all.filter((pending) => pending.status().kind === "pending");
      if (waiting.length === 0) return;
      await Promise.race(waiting.map((pending) => pending.settled));
      await new Promise((resolve) => setTimeout(resolve, STREAM_WINDOW_MS));
      continue;
    }
    if (!(await publish())) return;
  }
};
