import type {
  APIInteraction,
  APIInteractionResponse,
  APIMessageComponentInteraction,
} from "discord-api-types/v10";
import type { SerializedMessage } from "../core/components/message.ts";
import { createElement, type DisactElement } from "../core/element.ts";
import { DisactError } from "../core/errors.ts";
import { type ComponentEvent, createComponentEvent } from "../core/event.ts";
import type { HostEvent, HostNode, RenderedNode } from "../core/host.ts";
import type { JsonValue } from "../core/json.ts";
import { createRenderer, type Renderer } from "../core/renderer.ts";
import { serializeMessage } from "../core/serialize.ts";
import {
  type CustomIdData,
  decodeCustomId,
  encodeCustomId,
  handlerId,
  type ViewSnapshot,
} from "./custom-id.ts";
import { randomId } from "./encoding.ts";
import { InteractionContext, type InteractionInfo, interactionInfo } from "./interaction.ts";
import { createResponder, type Responder } from "./responder.ts";
import type { DiscordRestOptions } from "./rest.ts";
import type { StateStore } from "./store.ts";
import type { ViewAccess, ViewDefinition } from "./view.ts";

/** 応答の期限（3 秒）に余裕を持たせて、自動で defer するまでの時間 */
const DEFAULT_DEFER_AFTER_MS = 2000;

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
  /** custom_id に収まらない state の保存先。省略時は、収まらない場合にエラーになる */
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
}

/** 保存先の情報。store を使っている場合だけ instanceId を持つ */
interface Persistence {
  readonly instanceId: string | undefined;
  readonly revision: number | null;
}

type Finalized =
  | { readonly kind: "ok"; readonly message: SerializedMessage; readonly persistence: Persistence }
  | { readonly kind: "conflict" };

/**
 * disact のアプリケーションを作る。
 */
export const createDisact = (options: DisactOptions): Disact => {
  const views = new Map<string, ViewDefinition<never>>();
  for (const view of options.views) {
    if (views.has(view.name)) {
      throw new TypeError(`view の名前が重複しています: ${view.name}`);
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
  ): { renderer: Renderer; root: DisactElement } => {
    const renderer = createRenderer({
      state: snapshot.state,
      dev: options.dev,
      onWarning: options.onWarning,
    });
    // props は保存した JSON。JSON のオブジェクト以外は空の props として扱う
    const props =
      typeof snapshot.props === "object" && snapshot.props !== null ? snapshot.props : {};
    const root = createElement(
      InteractionContext.Provider,
      { value: info, children: createElement(view.component, props, null) },
      null,
    );
    return { renderer, root };
  };

  /**
   * 描画結果をメッセージの JSON にする。state が custom_id に収まらなければ store に保存する。
   */
  const finalize = async (
    view: ViewDefinition<never>,
    tree: readonly RenderedNode[],
    snapshot: ViewSnapshot,
    persistence: Persistence,
  ): Promise<Finalized> => {
    const inline = { kind: "inline", snapshot } as const;
    const fitsInline =
      encodeCustomId({
        view: view.name,
        version: view.version,
        handler: "0000000",
        payload: inline,
      }) !== undefined;

    let payload: CustomIdData["payload"] = inline;
    let next = persistence;
    if (!fitsInline) {
      if (options.store === undefined) {
        throw new DisactError(
          "props と state が custom_id に収まりません。createDisact の store を指定してください",
          [],
        );
      }
      const instanceId = persistence.instanceId ?? randomId();
      const saved = await options.store.save(instanceId, snapshot, persistence.revision);
      if (!saved) return { kind: "conflict" };
      payload = { kind: "ref", instanceId };
      next = { instanceId, revision: (persistence.revision ?? 0) + 1 };
    }

    const message = serializeMessage(tree, {
      customId: (node, event) => {
        const id = encodeCustomId({
          view: view.name,
          version: view.version,
          handler: handlerId(node.path, event),
          payload,
        });
        if (id === undefined) {
          throw new DisactError("custom_id が 100 文字を超えました", node.path);
        }
        return id;
      },
    });
    return { kind: "ok", message, persistence: next };
  };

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
   * component interaction を処理し、応答を responder に送る。
   */
  const processComponent = async (
    interaction: APIMessageComponentInteraction,
    data: CustomIdData,
    responder: Responder,
  ): Promise<void> => {
    const view = views.get(data.view);
    if (view === undefined || view.version !== data.version) {
      await responder.ephemeral(messages.expired);
      return;
    }
    const restored = await restore(data);
    if (restored === undefined) {
      await responder.ephemeral(messages.expired);
      return;
    }
    const { snapshot } = restored;
    let persistence = restored.persistence;
    const { renderer, root } = prepare(view, snapshot, interactionInfo(interaction));

    /**
     * 現在の state で描画し直してメッセージを更新する。競合したら false を返す。
     */
    const commit = async (): Promise<boolean> => {
      const tree = await renderer.render(root);
      const result = await finalize(
        view,
        tree,
        { props: snapshot.props, state: renderer.snapshot() },
        persistence,
      );
      if (result.kind === "conflict") {
        await responder.ephemeral(messages.conflict);
        return false;
      }
      persistence = result.persistence;
      await responder.update(result.message);
      return true;
    };

    const event = createComponentEvent(interaction, async () => {
      await commit();
    });
    if (!isAllowed(view.access, event)) {
      await responder.ephemeral(messages.forbidden);
      return;
    }

    const target = findHandler(await renderer.render(root), data.handler);
    if (target === undefined) {
      await responder.ephemeral(messages.expired);
      return;
    }
    await invokeHandler(target.node, target.event, event);
    await commit();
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
      const tree = await renderer.render(root);
      const result = await finalize(
        registered,
        tree,
        { props: snapshot.props, state: renderer.snapshot() },
        { instanceId: undefined, revision: null },
      );
      if (result.kind === "conflict") {
        // 新しい instance ID での保存は、ID の衝突が無い限り競合しない
        throw new DisactError("state の保存が競合しました", []);
      }
      return result.message;
    },

    dispatchComponent: async (interaction, dispatchOptions = {}) => {
      const data = decodeCustomId(interaction.data.custom_id);
      if (data === undefined) return undefined;

      const responder = createResponder(interaction, options.rest);
      const timer = setTimeout(responder.defer, options.deferAfterMs ?? DEFAULT_DEFER_AFTER_MS);
      const work = processComponent(interaction, data, responder)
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
    },
  };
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
    if (node.kind !== "host") continue;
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
