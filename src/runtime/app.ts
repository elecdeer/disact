import type {
  APIInteraction,
  APIInteractionResponse,
  APIMessageComponentInteraction,
  APIModalSubmitInteraction,
} from "discord-api-types/v10";
import type { SerializedMessage } from "../core/components/message.ts";
import { createElement, type DisactElement } from "../core/element.ts";
import { DisactError } from "../core/errors.ts";
import { type ComponentEvent, createComponentEvent } from "../core/event.ts";
import type { HostEvent, HostNode, NodePath, RenderedNode, SuspenseNode } from "../core/host.ts";
import type { JsonValue } from "../core/json.ts";
import {
  createRenderer,
  type PendingSuspense,
  type Renderer,
  renderToTree,
} from "../core/renderer.ts";
import { serializeMessage, serializeModal } from "../core/serialize.ts";
import { createModalRegistry, type ModalRegistry, ModalRejection } from "../modal/registry.ts";
import { parseModalValues, strictValues } from "../modal/values.ts";
import {
  type CustomIdData,
  decodeCustomId,
  encodeCustomId,
  handlerId,
  isDisactCustomId,
  shortId,
  type ViewSnapshot,
} from "./custom-id.ts";
import { randomId } from "./encoding.ts";
import { type InteractionInfo, interactionInfo, RuntimeContext } from "./interaction.ts";
import { createResponder, type Responder } from "./responder.ts";
import type { DiscordRestOptions } from "./rest.ts";
import type { StateStore } from "./store.ts";
import type { ViewAccess, ViewDefinition } from "./view.ts";

/** 応答の期限（3 秒）に余裕を持たせて、自動で defer するまでの時間 */
export const DEFAULT_DEFER_AFTER_MS = 2000;
/** Suspense の中身を待つ締め切りを、defer するまでの時間からどれだけ早めるか（描画後の保存やシリアライズの分） */
export const SUSPENSE_MARGIN_MS = 500;
/** Suspense の中身が 1 つできてから、ほかの中身も待ってまとめて編集する時間 */
const STREAM_WINDOW_MS = 200;

/** 利用者に返すシステムメッセージ */
export interface SystemMessages {
  /** view が見つからない、バージョンが違う、state が無いなど */
  readonly expired: string;
  /** access で許可されていないユーザーが操作した */
  readonly forbidden: string;
  /** handler や描画で例外が起きた */
  readonly error: string;
  /** 同じメッセージへの別の操作と競合した */
  readonly conflict: string;
}

const DEFAULT_MESSAGES: SystemMessages = {
  expired: "このメッセージの操作は期限切れです。もう一度コマンドを実行してください。",
  forbidden: "このメッセージを操作できるのは、コマンドを実行した人だけです。",
  error: "処理中にエラーが発生しました。",
  conflict: "ほかの操作と重なったため、反映できませんでした。もう一度お試しください。",
};

export interface DisactOptions {
  // 各 view の props の型は異なるため、props の型を問わない形で受け取る
  readonly views: readonly ViewDefinition<never>[];
  /** storage: "store" の view の props と state の保存先 */
  readonly store?: StateStore;
  /** 開発時のチェックを有効にする */
  readonly dev?: boolean;
  readonly onWarning?: (message: string) => void;
  /** handler や描画で起きた例外を受け取る */
  readonly onError?: (error: unknown) => void;
  readonly messages?: Partial<SystemMessages>;
  /** webhook でメッセージを更新するときの設定 */
  readonly rest?: DiscordRestOptions;
  /** 処理がこの時間を超えたら、先に応答（defer）だけ返す。省略時は 2000 ミリ秒 */
  readonly deferAfterMs?: number;
}

export interface RenderMessageOptions {
  /** 描画のきっかけになった interaction（スラッシュコマンドなど） */
  readonly interaction?: APIInteraction;
  /**
   * Suspense の中身を待つ締め切り（Date.now() と同じ基準のミリ秒）。onUpdate と一緒に指定する。
   * 間に合わなかった中身は、できしだい onUpdate で送る
   */
  readonly deadline?: number;
  /** Suspense の中身ができて、メッセージが変わったときに呼ばれる */
  readonly onUpdate?: (message: SerializedMessage) => Promise<void>;
  /** onUpdate を呼ぶ処理を登録する（Workers の ExecutionContext.waitUntil など） */
  readonly waitUntil?: (promise: Promise<unknown>) => void;
  /**
   * 送ったメッセージの今の内容を取得する。storage: "inline" の view で onUpdate を呼ぶ前に使い、
   * 別の操作で表示が変わっていたら、古い表示で上書きしないよう onUpdate を呼ばない。
   * 省略時は確かめずに onUpdate を呼ぶ
   */
  readonly fetchCurrent?: () => Promise<{ readonly components?: readonly unknown[] }>;
}

export interface DispatchOptions {
  /**
   * 最初の応答の後も続く処理を登録する。
   * Workers では ExecutionContext.waitUntil、常駐サーバーでは Promise を追跡する関数を渡す。
   * 省略時は追跡しない
   */
  readonly waitUntil?: (promise: Promise<unknown>) => void;
}

export interface Disact {
  /**
   * view を描画して、送信するメッセージの JSON を作る。
   */
  readonly renderMessage: <P extends object>(
    view: ViewDefinition<P>,
    props: P,
    options?: RenderMessageOptions,
  ) => Promise<SerializedMessage>;
  /**
   * ボタンやセレクトメニューの interaction を処理し、最初の応答を返す。
   * 処理が deferAfterMs を超えた場合や handler で flush した場合は、残りの更新を webhook で送る。
   * disact が作った custom_id でなければ undefined を返す。
   */
  readonly dispatchComponent: (
    interaction: APIMessageComponentInteraction,
    options?: DispatchOptions,
  ) => Promise<APIInteractionResponse | undefined>;
  /**
   * useModal で開いた modal の submit を処理し、最初の応答を返す。
   * disact が作った custom_id でなければ undefined を返す。
   */
  readonly dispatchModalSubmit: (
    interaction: APIModalSubmitInteraction,
    options?: DispatchOptions,
  ) => Promise<APIInteractionResponse | undefined>;
}

/** 保存先の情報。store を使っている場合だけ instanceId を持つ */
interface Persistence {
  readonly instanceId: string | undefined;
  readonly revision: number | null;
}

type Persisted =
  | {
      readonly kind: "ok";
      readonly payload: CustomIdData["payload"];
      readonly persistence: Persistence;
    }
  | { readonly kind: "conflict" };

/** 描画できる状態の view */
interface PreparedView {
  readonly renderer: Renderer;
  readonly root: DisactElement;
  readonly modals: ModalRegistry;
}

/**
 * disact のアプリケーションを作る。
 */
export const createDisact = (options: DisactOptions): Disact => {
  const views = new Map<string, ViewDefinition<never>>();
  for (const view of options.views) {
    if (views.has(view.name)) {
      throw new TypeError(`view の名前が重複しています: ${view.name}`);
    }
    if (view.storage === "store" && options.store === undefined) {
      throw new TypeError(
        `view「${view.name}」は storage: "store" なので、createDisact の store を指定してください`,
      );
    }
    views.set(view.name, view);
  }
  const messages = { ...DEFAULT_MESSAGES, ...options.messages };

  /**
   * view を描画できる状態の Renderer とルート要素を用意する。
   */
  const prepare = (
    view: ViewDefinition<never>,
    snapshot: ViewSnapshot,
    info: InteractionInfo,
  ): PreparedView => {
    const renderer = createRenderer({
      state: snapshot.state,
      dev: options.dev,
      onWarning: options.onWarning,
    });
    const modals = createModalRegistry();
    // props は保存した JSON。JSON のオブジェクト以外は空の props として扱う
    const props =
      typeof snapshot.props === "object" && snapshot.props !== null ? snapshot.props : {};
    const root = createElement(
      RuntimeContext.Provider,
      { value: { info, modals }, children: createElement(view.component, props, null) },
      null,
    );
    return { renderer, root, modals };
  };

  /**
   * view の状態を、custom_id に埋め込むか store に保存する。
   */
  const persist = async (
    view: ViewDefinition<never>,
    snapshot: ViewSnapshot,
    persistence: Persistence,
  ): Promise<Persisted> => {
    if (view.storage === "inline") {
      const inline = { kind: "inline", snapshot } as const;
      const fits =
        encodeCustomId({
          view: view.name,
          version: view.version,
          // handler の識別子は固定長なので、収まるかの判定には任意の値を使える
          handler: shortId(""),
          payload: inline,
        }) !== undefined;
      if (!fits) {
        throw new DisactError(
          `view「${view.name}」の props と state が custom_id に収まりません。props や state を小さくするか、defineView で storage: "store" を指定して store に保存してください`,
          [],
        );
      }
      return { kind: "ok", payload: inline, persistence };
    }

    // storage: "store" の view は、createDisact の時点で store があることを確かめている
    if (options.store === undefined) throw new DisactError("store が指定されていません", []);
    const instanceId = persistence.instanceId ?? randomId();
    const saved = await options.store.save(instanceId, snapshot, persistence.revision);
    if (!saved) return { kind: "conflict" };
    return {
      kind: "ok",
      payload: { kind: "ref", instanceId },
      persistence: { instanceId, revision: (persistence.revision ?? 0) + 1 },
    };
  };

  /**
   * custom_id を組み立てる。100 文字を超えたらエラーにする。
   */
  const customIdOf = (
    view: ViewDefinition<never>,
    handler: string,
    payload: CustomIdData["payload"],
    path: NodePath,
  ): string => {
    const id = encodeCustomId({ view: view.name, version: view.version, handler, payload });
    if (id === undefined) throw new DisactError("custom_id が 100 文字を超えました", path);
    return id;
  };

  /**
   * 描画結果をメッセージの JSON にする。
   */
  const toMessage = (
    view: ViewDefinition<never>,
    tree: readonly RenderedNode[],
    payload: CustomIdData["payload"],
  ): SerializedMessage =>
    serializeMessage(tree, {
      customId: (node, event) => customIdOf(view, handlerId(node.path, event), payload, node.path),
    });

  /**
   * 保存されている view の状態を取り出す。見つからなければ undefined を返す。
   */
  const restore = async (
    data: CustomIdData,
  ): Promise<{ snapshot: ViewSnapshot; persistence: Persistence } | undefined> => {
    if (data.payload.kind === "inline") {
      return {
        snapshot: data.payload.snapshot,
        persistence: { instanceId: undefined, revision: null },
      };
    }
    const instanceId = data.payload.instanceId;
    const stored = await options.store?.load(instanceId);
    if (stored === undefined) return undefined;
    return { snapshot: stored.snapshot, persistence: { instanceId, revision: stored.revision } };
  };

  /**
   * custom_id から view を復元し、描画できる状態にする。復元できなければ期限切れを応答して undefined を返す。
   */
  const resume = async (
    data: CustomIdData,
    responder: Responder,
    info: InteractionInfo,
    deadline: number,
    /** 操作される前のメッセージの components */
    previous: readonly unknown[] | undefined,
  ): Promise<
    | {
        readonly view: ViewDefinition<never>;
        readonly prepared: PreparedView;
        readonly snapshot: ViewSnapshot;
        /** 現在の state で描画し直してメッセージを更新する。競合したら false を返す */
        readonly commit: () => Promise<boolean>;
        /** open が要求された modal を開く */
        readonly openModal: (id: string) => Promise<void>;
        /**
         * 最後の commit で間に合わなかった Suspense の中身ができしだい、メッセージを編集する。
         * 失敗しても reject せず onError に渡す
         */
        readonly stream: () => Promise<void>;
      }
    | undefined
  > => {
    const view = views.get(data.view);
    const restored =
      view !== undefined && view.version === data.version ? await restore(data) : undefined;
    if (view === undefined || restored === undefined) {
      await responder.ephemeral(messages.expired);
      return undefined;
    }
    const { snapshot } = restored;
    let persistence = restored.persistence;
    const prepared = prepare(view, snapshot, info);
    const { renderer, root, modals } = prepared;

    let lastTree: RenderedNode[] = [];
    // 応答がまだ Discord に反映されていなければ、元のメッセージは操作される前のまま
    const guard = createDisplayGuard(previous === undefined ? [] : [previous]);
    /** 最後に送ったメッセージに中身が入っている Suspense */
    let shown: ReadonlySet<PendingSuspense> = new Set();

    /**
     * 描画結果をメッセージにして送る。
     */
    const send = async (
      tree: readonly RenderedNode[],
      payload: CustomIdData["payload"],
    ): Promise<void> => {
      const message = toMessage(view, tree, payload);
      // シリアライズと同期的に記録する（その後にできた中身は、まだ送っていないものとして扱う）
      shown = settledSuspenses(renderer);
      guard.sent(message.components);
      await responder.update(message);
    };

    /**
     * 現在の state を保存する。競合したら競合を応答して undefined を返す。
     */
    const save = async (): Promise<
      { tree: RenderedNode[]; payload: CustomIdData["payload"] } | undefined
    > => {
      const tree = await renderer.render(root, { deadline: Math.max(deadline, Date.now()) });
      lastTree = tree;
      const result = await persist(
        view,
        { props: snapshot.props, state: renderer.snapshot() },
        persistence,
      );
      if (result.kind === "conflict") {
        await responder.ephemeral(messages.conflict);
        return undefined;
      }
      persistence = result.persistence;
      return { tree, payload: result.payload };
    };

    return {
      view,
      prepared,
      snapshot,
      commit: async () => {
        const saved = await save();
        if (saved === undefined) return false;
        await send(saved.tree, saved.payload);
        return true;
      },
      stream: () =>
        streamPending(
          renderer,
          options.onError,
          () => lastTree,
          () => shown,
          async () => {
            // inline の view は保存の競合で検出できないので、今のメッセージと比べる
            if (view.storage === "inline" && !(await guard.isUnchanged(responder.original))) {
              return false;
            }
            const result = await persist(
              view,
              { props: snapshot.props, state: renderer.snapshot() },
              persistence,
            );
            // ほかの操作で新しい表示に変わっているので、古い表示で上書きしない
            if (result.kind === "conflict") return false;
            persistence = result.persistence;
            await send(lastTree, result.payload);
            return true;
          },
          // 操作の結果は最初の応答で反映済みなので、差し替えの失敗は利用者にエラーとして見せない
        ).catch((error: unknown) => options.onError?.(error)),
      openModal: async (id) => {
        // modal は最初の応答でしか開けない。応答済みなら state を保存せずに失敗させる
        if (responder.responded()) {
          throw new DisactError(
            "modal は最初の応答でしか開けません。flush した後や、処理が遅れて自動で defer した後には open できません",
            [],
          );
        }
        const saved = await save();
        if (saved === undefined) return;
        const entry = modals.entries.get(id);
        if (entry === undefined || entry.pending === null) {
          throw new DisactError("open した modal が見つかりません", []);
        }
        const modal = serializeModal(await renderToTree(await entry.render(entry.pending)));
        responder.modal({
          custom_id: customIdOf(view, modalHandlerId(id), saved.payload, []),
          ...modal,
        });
      },
    };
  };

  /**
   * component interaction を処理し、応答を responder に送る。
   */
  const processComponent = async (
    interaction: APIMessageComponentInteraction,
    data: CustomIdData,
    responder: Responder,
    deadline: number,
  ): Promise<void> => {
    const resumed = await resume(
      data,
      responder,
      interactionInfo(interaction),
      deadline,
      interaction.message.components,
    );
    if (resumed === undefined) return;
    const { view, prepared, commit, openModal, stream } = resumed;

    const event = createComponentEvent(interaction, async () => {
      await commit();
    });
    if (!isAllowed(view.access, event)) {
      await responder.ephemeral(messages.forbidden);
      return;
    }

    // Suspense の外や fallback のボタンなら、中身の読み込みを待たずに見つけられる
    const lookupTree = await prepared.renderer.render(prepared.root, { mode: "lookup", deadline });
    const target = await findAfterPending(prepared.renderer, () =>
      findHandler(lookupTree, data.handler),
    );
    if (target === undefined) {
      await responder.ephemeral(messages.expired);
      return;
    }
    await invokeHandler(target.node, target.event, event);

    const openRequest = prepared.modals.openRequest;
    if (openRequest !== undefined) {
      await openModal(openRequest);
      return;
    }
    if (await commit()) await stream();
  };

  /**
   * modal submit を処理し、応答を responder に送る。
   */
  const processModalSubmit = async (
    interaction: APIModalSubmitInteraction,
    data: CustomIdData,
    responder: Responder,
    deadline: number,
  ): Promise<void> => {
    const resumed = await resume(
      data,
      responder,
      interactionInfo(interaction),
      deadline,
      interaction.message?.components,
    );
    if (resumed === undefined) return;
    const { prepared, commit, stream } = resumed;

    await prepared.renderer.render(prepared.root, { mode: "lookup", deadline });
    const findEntry = () =>
      [...prepared.modals.entries].find(([id]) => modalHandlerId(id) === data.handler);
    // Suspense の中身にある useModal なら、中身の読み込みを待ってから探す
    const found = await findAfterPending(prepared.renderer, findEntry);
    const entry = found?.[1];
    if (entry === undefined || entry.pending === null) {
      await responder.ephemeral(messages.expired);
      return;
    }

    const user = interaction.member?.user ?? interaction.user;
    if (user === undefined) throw new TypeError("interaction に操作したユーザーの情報がありません");
    const values = parseModalValues(interaction.data);
    try {
      await entry.submit(options.dev === true ? strictValues(values) : values, entry.pending, {
        user,
        interaction,
        reject: (message) => {
          throw new ModalRejection(message);
        },
      });
    } catch (error) {
      if (error instanceof ModalRejection) {
        await responder.ephemeral(error.message);
        return;
      }
      throw error;
    }
    entry.clear();
    if (await commit()) await stream();
  };

  /**
   * 処理を始め、期限を過ぎたら defer する。最初の応答を返す。
   */
  const run = (
    interaction: { readonly application_id: string; readonly token: string },
    process: (responder: Responder, deadline: number) => Promise<void>,
    dispatchOptions: DispatchOptions,
  ): Promise<APIInteractionResponse> => {
    const responder = createResponder(interaction, options.rest);
    const deferAfterMs = options.deferAfterMs ?? DEFAULT_DEFER_AFTER_MS;
    const timer = setTimeout(responder.defer, deferAfterMs);
    const deadline = Date.now() + deferAfterMs - SUSPENSE_MARGIN_MS;
    const work = process(responder, deadline)
      .catch(async (error: unknown) => {
        options.onError?.(error);
        await responder.ephemeral(messages.error);
      })
      .catch((error: unknown) => {
        // エラーの通知自体が失敗した場合（webhook の失敗など）
        options.onError?.(error);
        responder.defer();
      })
      .finally(() => clearTimeout(timer));
    dispatchOptions.waitUntil?.(work);
    return responder.initial;
  };

  return {
    renderMessage: async (view, props, renderOptions = {}) => {
      const registered = views.get(view.name);
      if (registered !== view) {
        throw new TypeError(`createDisact の views に登録されていない view です: ${view.name}`);
      }
      // defineView の型で、props は JSON として保存できる値に限られている
      const snapshot: ViewSnapshot = { props: props as JsonValue, state: {} };
      const { renderer, root } = prepare(
        registered,
        snapshot,
        interactionInfo(renderOptions.interaction),
      );
      const { onUpdate, fetchCurrent } = renderOptions;
      // onUpdate が無ければ、間に合わなかった中身を後から送れないので、中身ができるまで待つ
      const tree = await renderer.render(
        root,
        onUpdate === undefined ? {} : { deadline: renderOptions.deadline },
      );
      const result = await persist(
        registered,
        { props: snapshot.props, state: renderer.snapshot() },
        { instanceId: undefined, revision: null },
      );
      if (result.kind === "conflict") {
        // 新しい instance ID での保存は、ID の衝突が無い限り競合しない
        throw new DisactError("state の保存が競合しました", []);
      }
      let persistence = result.persistence;
      const message = toMessage(registered, tree, result.payload);
      // シリアライズと同期的に記録する（その後にできた中身は、まだ送っていないものとして扱う）
      let shown = settledSuspenses(renderer);
      if (onUpdate !== undefined && renderer.pending().length > 0) {
        // 返信がまだ Discord に反映されていなければ、元のメッセージは defer した直後の部品の無いもの
        const guard = createDisplayGuard([[]]);
        guard.sent(message.components);
        const streaming = streamPending(
          renderer,
          options.onError,
          () => tree,
          () => shown,
          async () => {
            // inline の view は保存の競合で検出できないので、今のメッセージと比べる
            if (
              registered.storage === "inline" &&
              fetchCurrent !== undefined &&
              !(await guard.isUnchanged(fetchCurrent))
            ) {
              return false;
            }
            const next = await persist(
              registered,
              { props: snapshot.props, state: renderer.snapshot() },
              persistence,
            );
            if (next.kind === "conflict") return false;
            persistence = next.persistence;
            const updated = toMessage(registered, tree, next.payload);
            shown = settledSuspenses(renderer);
            guard.sent(updated.components);
            await onUpdate(updated);
            return true;
          },
        ).catch((error: unknown) => options.onError?.(error));
        renderOptions.waitUntil?.(streaming);
      }
      return message;
    },

    dispatchComponent: async (interaction, dispatchOptions = {}) => {
      const customId = interaction.data.custom_id;
      const data = decodeCustomId(customId);
      if (data === undefined) {
        // 形式の古い custom_id など、disact のものだが読めない場合は期限切れとして返す
        return isDisactCustomId(customId) ? ephemeralResponse(messages.expired) : undefined;
      }
      return run(
        interaction,
        (responder, deadline) => processComponent(interaction, data, responder, deadline),
        dispatchOptions,
      );
    },

    dispatchModalSubmit: async (interaction, dispatchOptions = {}) => {
      const customId = interaction.data.custom_id;
      const data = decodeCustomId(customId);
      if (data === undefined) {
        // 形式の古い custom_id など、disact のものだが読めない場合は期限切れとして返す
        return isDisactCustomId(customId) ? ephemeralResponse(messages.expired) : undefined;
      }
      return run(
        interaction,
        (responder, deadline) => processModalSubmit(interaction, data, responder, deadline),
        dispatchOptions,
      );
    },
  };
};

/**
 * 操作したユーザーにだけ見えるテキストの応答を作る。
 */
const ephemeralResponse = (content: string): APIInteractionResponse => ({
  type: 4,
  data: { content, flags: 1 << 6, allowed_mentions: { parse: [] } },
});

/**
 * useModal の ID から、modal の custom_id に入れる識別子を作る。
 */
const modalHandlerId = (id: string): string => shortId(`${id}#modal`);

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
  readonly isUnchanged: (
    fetchCurrent: () => Promise<{ readonly components?: readonly unknown[] }>,
  ) => Promise<boolean>;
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
 * find で見つかるまで、読み込み中の Suspense の中身を待って探し直す。読み込み中のものが無くなったら undefined を返す。
 * 中身の中にある Suspense は外側の中身ができてから登録されるので、一度待つだけでは足りない。
 */
const findAfterPending = async <T>(
  renderer: Renderer,
  find: () => T | undefined,
): Promise<T | undefined> => {
  for (;;) {
    const found = find();
    if (found !== undefined) return found;
    const waiting = renderer.pending().filter((pending) => pending.status().kind === "pending");
    if (waiting.length === 0) return undefined;
    await Promise.all(waiting.map((pending) => pending.settled));
  }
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

/**
 * 操作したユーザーが view を操作できるか判定する。
 */
const isAllowed = (access: ViewAccess, event: ComponentEvent): boolean => {
  if (access === "anyone") return true;
  if (typeof access === "function") return access(event);
  // コマンドへの応答でないメッセージには実行者がいないので、誰でも操作できる
  const invoker = event.interaction.message.interaction_metadata?.user.id;
  return invoker === undefined || invoker === event.user.id;
};

/**
 * 描画結果から、custom_id の handler に対応する host 要素とイベントを探す。
 */
const findHandler = (
  nodes: readonly RenderedNode[],
  handler: string,
): { node: HostNode; event: HostEvent } | undefined => {
  for (const node of nodes) {
    if (node.kind === "text") continue;
    if (node.kind === "suspense") {
      // 読み込み中に表示していた fallback のボタンも押せるよう、両方を探す
      const found = findHandler(node.fallback, handler) ?? findHandler(node.content ?? [], handler);
      if (found !== undefined) return found;
      continue;
    }
    for (const [name, event] of Object.entries(node.definition.events ?? {})) {
      if (handlerId(node.path, name) === handler) return { node, event };
    }
    const found =
      findHandler(node.children, handler) ??
      Object.values(node.slots).reduce<{ node: HostNode; event: HostEvent } | undefined>(
        (result, slot) => result ?? findHandler(slot, handler),
        undefined,
      );
    if (found !== undefined) return found;
  }
  return undefined;
};

/**
 * host 要素の handler を呼び出す。handler が指定されていなければ何もしない。
 */
const invokeHandler = async (
  node: HostNode,
  hostEvent: HostEvent,
  event: ComponentEvent,
): Promise<void> => {
  const props = node.props;
  if (typeof props !== "object" || props === null) return;
  const handler: unknown = Reflect.get(props, hostEvent.prop);
  if (typeof handler !== "function") return;
  // handler の引数は host 定義の args が props の型に合わせて作る
  await (handler as (...args: readonly unknown[]) => unknown)(...hostEvent.args(event));
};
