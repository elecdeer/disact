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
import { createRenderer, type Renderer, type StateSnapshot } from "../core/renderer.ts";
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
import type { StateStore } from "./store.ts";
import type { ViewAccess, ViewDefinition } from "./view.ts";

const FLAG_EPHEMERAL = 1 << 6;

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
}

export interface RenderMessageOptions {
  /** 描画のきっかけになった interaction（スラッシュコマンドなど） */
  readonly interaction?: APIInteraction;
}

export interface Disact {
  /**
   * view を描画して、送信するメッセージの JSON を作る。
   */
  renderMessage<P extends object>(
    view: ViewDefinition<P>,
    props: P,
    options?: RenderMessageOptions,
  ): Promise<SerializedMessage>;
  /**
   * ボタンやセレクトメニューの interaction を処理し、応答を返す。
   * disact が作った custom_id でなければ undefined を返す。
   */
  dispatchComponent(
    interaction: APIMessageComponentInteraction,
  ): Promise<APIInteractionResponse | undefined>;
}

/** 保存先の情報。store を使っている場合だけ instanceId を持つ */
interface Persistence {
  readonly instanceId: string | undefined;
  readonly revision: number | null;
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
  ): Promise<SerializedMessage | "conflict"> => {
    const inline = { kind: "inline", snapshot } as const;
    const fitsInline =
      encodeCustomId({
        view: view.name,
        version: view.version,
        handler: "0000000",
        payload: inline,
      }) !== undefined;

    let payload: CustomIdData["payload"] = inline;
    if (!fitsInline) {
      if (options.store === undefined) {
        throw new DisactError(
          "props と state が custom_id に収まりません。createDisact の store を指定してください",
          [],
        );
      }
      const instanceId = persistence.instanceId ?? randomId();
      const saved = await options.store.save(instanceId, snapshot, persistence.revision);
      if (!saved) return "conflict";
      payload = { kind: "ref", instanceId };
    }

    return serializeMessage(tree, {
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
   * 例外を onError に渡し、利用者向けのエラー応答を返す。
   */
  const fail = (error: unknown): APIInteractionResponse => {
    options.onError?.(error);
    return ephemeral(messages.error);
  };

  return {
    async renderMessage(view, props, renderOptions = {}) {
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
      const message = await finalize(
        registered,
        tree,
        { props: snapshot.props, state: renderer.snapshot() },
        { instanceId: undefined, revision: null },
      );
      if (message === "conflict") {
        // 新しい instance ID での保存は競合しない
        throw new DisactError("state の保存が競合しました", []);
      }
      return message;
    },

    async dispatchComponent(interaction) {
      const data = decodeCustomId(interaction.data.custom_id);
      if (data === undefined) return undefined;

      const view = views.get(data.view);
      if (view === undefined || view.version !== data.version) return ephemeral(messages.expired);

      try {
        const restored = await restore(data);
        if (restored === undefined) return ephemeral(messages.expired);
        const { snapshot, persistence } = restored;

        const event = createComponentEvent(interaction);
        if (!isAllowed(view.access, event)) return ephemeral(messages.forbidden);

        const { renderer, root } = prepare(view, snapshot, interactionInfo(interaction));
        const target = findHandler(await renderer.render(root), data.handler);
        if (target === undefined) return ephemeral(messages.expired);

        await invokeHandler(target.node, target.event, event);

        const tree = await renderer.render(root);
        const state: StateSnapshot = renderer.snapshot();
        const message = await finalize(view, tree, { props: snapshot.props, state }, persistence);
        if (message === "conflict") return ephemeral(messages.conflict);
        return { type: 7, data: message };
      } catch (error) {
        return fail(error);
      }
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

/**
 * 操作したユーザーにだけ見えるテキストの応答を作る。
 */
const ephemeral = (content: string): APIInteractionResponse => {
  return { type: 4, data: { content, flags: FLAG_EPHEMERAL, allowed_mentions: { parse: [] } } };
};
