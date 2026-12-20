import { Message, type SerializedMessage } from "./components/message.ts";
import { Modal, type SerializedModal } from "./components/modal.ts";
import { DisactError } from "./errors.ts";
import {
  type AnyHostComponent,
  type CountRange,
  expandSuspense,
  getHostDefinition,
  type HostComponent,
  type HostDefinition,
  type HostNode,
  type HostOutput,
  type NodePath,
  type RenderedNode,
  type SerializeContext,
  type TextNode,
} from "./host.ts";
import { escapeMarkdown } from "./markdown.ts";

/** Components V2 のメッセージに含められるコンポーネントの最大数（入れ子を含む） */
export const MAX_COMPONENTS = 40;

/** custom_id の最大長 */
export const MAX_CUSTOM_ID_LENGTH = 100;

export interface SerializeOptions {
  /** interaction を受け取る要素の custom_id を決める */
  readonly customId: (node: HostNode, event: string) => string;
  /** 開発時のチェック（attachment:// の参照先が files にあるかなど）を行う */
  readonly dev?: boolean;
}

const ATTACHMENT_PREFIX = "attachment://";

/**
 * 描画結果のツリーを、Discord に送るメッセージの JSON にする。
 * ルートが `<Message>` でなければ、既定の設定の `<Message>` で包んだものとして扱う。
 */
export const serializeMessage = (
  tree: readonly RenderedNode[],
  options: SerializeOptions,
): SerializedMessage => {
  const messageDefinition = definitionOf(Message);
  const plain = expandSuspense(tree);
  const [first] = plain;
  const root: HostNode =
    plain.length === 1 && first?.kind === "host" && first.definition === messageDefinition
      ? first
      : {
          kind: "host",
          definition: messageDefinition,
          props: {},
          children: plain,
          slots: {},
          path: [],
        };

  const context = createSerializeContext(options);
  const message = context.serializeNode(root, messageDefinition);

  const count = countComponents(message.components);
  if (count > MAX_COMPONENTS) {
    throw new DisactError(
      `コンポーネントは入れ子も含めて最大 ${MAX_COMPONENTS} 個です（${count} 個）`,
      root.path,
    );
  }
  if (options.dev === true) checkAttachmentReferences(message, root.path);
  return message;
};

/**
 * `attachment://<ファイル名>` で参照しているファイルが、すべて files にあることを確かめる。
 * 本番では確かめない（参照の取り違えは Discord がエラーにするか、表示されないだけで済むため）。
 */
const checkAttachmentReferences = (message: SerializedMessage, path: NodePath): void => {
  const names = new Set((message.files ?? []).map((file) => file.name));
  const missing = [...new Set(attachmentReferences(message.components))].filter(
    (name) => !names.has(name),
  );
  if (missing.length > 0) {
    throw new DisactError(
      `${missing.map((name) => `attachment://${name}`).join("・")} で参照しているファイルが <Message files> にありません`,
      path,
    );
  }
};

/**
 * components の中の `attachment://<ファイル名>` の参照から、ファイル名を集める。
 * Raw で書いた部品も含めるため、JSON をたどって url の値を探す（TextDisplay の本文などは参照ではないので見ない）。
 */
export const attachmentReferences = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(attachmentReferences);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    key === "url" && typeof child === "string" && child.startsWith(ATTACHMENT_PREFIX)
      ? [child.slice(ATTACHMENT_PREFIX.length)]
      : attachmentReferences(child),
  );
};

/**
 * 描画結果のツリーを、modal の JSON（custom_id を除く）にする。ルートは `<Modal>` でなければならない。
 */
export const serializeModal = (tree: readonly RenderedNode[]): SerializedModal => {
  const modalDefinition = definitionOf(Modal);
  const roots = expandSuspense(tree).filter(
    (node) => node.kind === "host" || node.value.trim() !== "",
  );
  const [root] = roots;
  if (roots.length !== 1 || root?.kind !== "host" || root.definition !== modalDefinition) {
    throw new DisactError("modal の描画結果は <Modal> 要素 1 つにしてください", []);
  }
  // 入力欄の custom_id は name をそのまま使うので、customId は呼ばれない
  const context = createSerializeContext({
    customId: (node) => {
      throw new DisactError("modal の中には interaction を受け取る要素を置けません", node.path);
    },
  });
  return context.serializeNode(root, modalDefinition);
};

/**
 * host コンポーネントの定義を取り出す。
 */
const definitionOf = <P, Out>(component: HostComponent<P, Out>): HostDefinition<P, Out> => {
  const definition = getHostDefinition(component);
  if (definition === undefined) {
    throw new TypeError(`${component.name} は host コンポーネントではありません`);
  }
  // 定義は createHost で component と対にして登録したものなので、型も対応している
  return definition as HostDefinition<P, Out>;
};

/**
 * 許可する host コンポーネントの一覧を、出力型つきの定義の一覧にする。
 */
const definitionsOf = <C extends readonly AnyHostComponent[]>(
  allowed: C,
): HostDefinition<never, HostOutput<C[number]>>[] => {
  // 各定義の出力型は C の要素の出力型のいずれかなので、union として扱える
  return allowed.map((component) => definitionOf(component)) as HostDefinition<
    never,
    HostOutput<C[number]>
  >[];
};

/**
 * SerializeContext を作る。
 */
const createSerializeContext = (
  options: SerializeOptions,
): SerializeContext & {
  serializeNode: <Out>(node: HostNode, definition: HostDefinition<never, Out>) => Out;
} => {
  // 戻り値が never の関数を制御フロー解析に効かせるため、型注釈を明示する
  const fail: (node: HostNode, message: string) => never = (node, message) => {
    throw new DisactError(message, node.path);
  };

  /**
   * ノードを、そのノード自身の定義でシリアライズする。
   */
  const serializeNode = <Out>(node: HostNode, definition: HostDefinition<never, Out>): Out =>
    // node.definition === definition であることを呼び出し側で確認しているので、props の型も一致する
    (definition as HostDefinition<unknown, Out>).serialize(node, context);

  /**
   * 子が allowed のいずれかであることを確かめてシリアライズする。
   */
  const serializeAllowed = <Out>(
    child: HostNode,
    parent: HostNode,
    definitions: readonly HostDefinition<never, Out>[],
  ): Out => {
    const definition = definitions.find((candidate) => candidate === child.definition);
    if (definition === undefined) {
      const names = definitions.map((candidate) => candidate.name).join(" / ");
      fail(
        child,
        `${parent.definition.name} の中には ${child.definition.name} を置けません（置けるのは ${names}）`,
      );
    }
    return serializeNode(child, definition);
  };

  /**
   * 子の文字列を変換して連結する。子に要素があればエラー。
   */
  const joinText = (node: HostNode, convert: (text: TextNode) => string): string =>
    expandSuspense(node.children)
      .map((child) => {
        if (child.kind === "host") {
          fail(child, `${node.definition.name} の子には文字列しか置けません`);
        }
        return convert(child);
      })
      .join("");

  const text = (node: HostNode): string => joinText(node, (child) => child.value);

  /**
   * 子を Markdown にする。文字列はエスケープし、書式の要素（<b> など）はその規則で書き出す。
   * 行頭かどうかは前の出力とつないだ後の位置で決まるので、順に連結しながら書き出す。
   */
  const renderMarkdown = (nodes: readonly RenderedNode[], atLineStart: boolean): string => {
    let output = "";
    for (const child of expandSuspense(nodes)) {
      const lineStart = output === "" ? atLineStart : output.endsWith("\n");
      if (child.kind === "text") {
        output += child.markdown ? child.value : escapeMarkdown(child.value, lineStart);
        continue;
      }
      const { definition } = child;
      if (definition.markdown === undefined) {
        fail(
          child,
          `${definition.name} は TextDisplay の中に置けません。置けるのは文字列と書式（<b>・<ul>・<Mention> など）だけです`,
        );
      }
      output += definition.markdown(child, {
        atLineStart: lineStart,
        render: renderMarkdown,
        text,
        fail,
      });
    }
    return output;
  };

  const context = {
    serializeNode,
    fail,

    children: <const C extends readonly AnyHostComponent[]>(
      node: HostNode,
      allowed: C,
      range: CountRange = {},
    ): HostOutput<C[number]>[] => {
      const definitions = definitionsOf(allowed);
      const result: HostOutput<C[number]>[] = [];
      for (const child of expandSuspense(node.children)) {
        if (child.kind === "text") {
          if (child.value.trim() === "") continue;
          fail(node, `${node.definition.name} の子に文字列は置けません`);
        }
        result.push(serializeAllowed(child, node, definitions));
      }
      const { min, max } = range;
      if (min !== undefined && result.length < min) {
        fail(node, `子の要素は ${min} 個以上必要です（${result.length} 個）`);
      }
      if (max !== undefined && result.length > max) {
        fail(node, `子の要素は最大 ${max} 個です（${result.length} 個）`);
      }
      return result;
    },

    slot: <const C extends readonly AnyHostComponent[]>(
      node: HostNode,
      name: string,
      allowed: C,
    ): HostOutput<C[number]> => {
      const items = expandSuspense(node.slots[name] ?? []).filter(
        (item) => item.kind === "host" || item.value.trim() !== "",
      );
      const [item] = items;
      if (items.length !== 1 || item === undefined) {
        fail(node, `${name} には要素を 1 つだけ指定してください（${items.length} 個）`);
      }
      if (item.kind === "text") {
        fail(node, `${name} に文字列は指定できません`);
      }
      return serializeAllowed(item, node, definitionsOf(allowed));
    },

    text,

    // 行単位の書式は末尾に改行を付けるので、最後の改行は取り除く
    markdown: (node: HostNode): string => renderMarkdown(node.children, true).replace(/\n+$/, ""),

    customId: (node: HostNode, event: string): string => {
      const id = options.customId(node, event);
      if (id.length < 1 || id.length > MAX_CUSTOM_ID_LENGTH) {
        fail(node, `custom_id は 1〜${MAX_CUSTOM_ID_LENGTH} 文字です（${id.length} 文字）`);
      }
      return id;
    },
  };
  return context;
};

/**
 * JSON 上のコンポーネントの数を、入れ子も含めて数える。
 * <Raw> で差し込んだ JSON も数えられるよう、出力側で数える。
 */
const countComponents = (components: readonly unknown[]): number => {
  let count = 0;
  for (const component of components) {
    if (typeof component !== "object" || component === null) continue;
    count += 1;
    if ("components" in component && Array.isArray(component.components)) {
      count += countComponents(component.components);
    }
    if ("accessory" in component) {
      count += countComponents([component.accessory]);
    }
    // Collapsible の items と OverflowMenu の groups は数えず、その中の部品だけを数える
    // （MediaGallery の items は部品を持たないので 0 になる）
    for (const key of ["items", "groups"]) {
      const value: unknown = Reflect.get(component, key);
      if (Array.isArray(value)) count += countNested(value);
    }
  }
  return count;
};

/**
 * Collapsible の項目や OverflowMenu のグループが持つ部品の数を数える。
 */
const countNested = (containers: readonly unknown[]): number => {
  let count = 0;
  for (const container of containers) {
    if (typeof container !== "object" || container === null) continue;
    if ("components" in container && Array.isArray(container.components)) {
      count += countComponents(container.components);
    }
  }
  return count;
};
