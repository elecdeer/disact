import { Message, type SerializedMessage } from "./components/message.ts";
import { DisactError } from "./errors.ts";
import {
  type AnyHostComponent,
  type CountRange,
  getHostDefinition,
  type HostComponent,
  type HostDefinition,
  type HostNode,
  type HostOutput,
  type RenderedNode,
  type SerializeContext,
} from "./host.ts";
import { escapeMarkdown } from "./markdown.ts";

/** Components V2 のメッセージに含められるコンポーネントの最大数（入れ子を含む） */
export const MAX_COMPONENTS = 40;

/** custom_id の最大長 */
export const MAX_CUSTOM_ID_LENGTH = 100;

export interface SerializeOptions {
  /** interaction を受け取る要素の custom_id を決める */
  readonly customId: (node: HostNode, event: string) => string;
}

/**
 * 描画結果のツリーを、Discord に送るメッセージの JSON にする。
 * ルートが `<Message>` でなければ、既定の設定の `<Message>` で包んだものとして扱う。
 */
export const serializeMessage = (
  tree: readonly RenderedNode[],
  options: SerializeOptions,
): SerializedMessage => {
  const messageDefinition = definitionOf(Message);
  const [first] = tree;
  const root: HostNode =
    tree.length === 1 && first?.kind === "host" && first.definition === messageDefinition
      ? first
      : {
          kind: "host",
          definition: messageDefinition,
          props: {},
          children: tree,
          slots: {},
          path: [],
        };

  const context = new Serializer(options);
  const message = context.serializeNode(root, messageDefinition);

  const count = countComponents(message.components);
  if (count > MAX_COMPONENTS) {
    throw new DisactError(
      `コンポーネントは入れ子も含めて最大 ${MAX_COMPONENTS} 個です（${count} 個）`,
      root.path,
    );
  }
  return message;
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
 * SerializeContext の実装。
 */
class Serializer implements SerializeContext {
  readonly #options: SerializeOptions;

  constructor(options: SerializeOptions) {
    this.#options = options;
  }

  /**
   * ノードを、そのノード自身の定義でシリアライズする。
   */
  serializeNode<Out>(node: HostNode, definition: HostDefinition<never, Out>): Out {
    // node.definition === definition であることを呼び出し側で確認しているので、props の型も一致する
    return (definition as HostDefinition<unknown, Out>).serialize(node, this);
  }

  children<const C extends readonly AnyHostComponent[]>(
    node: HostNode,
    allowed: C,
    range: CountRange = {},
  ): HostOutput<C[number]>[] {
    const definitions = definitionsOf(allowed);
    const result: HostOutput<C[number]>[] = [];
    for (const child of node.children) {
      if (child.kind === "text") {
        if (child.value.trim() === "") continue;
        this.fail(node, `${node.definition.name} の子に文字列は置けません`);
      }
      result.push(this.#serializeAllowed(child, node, definitions));
    }
    const { min, max } = range;
    if (min !== undefined && result.length < min) {
      this.fail(node, `子の要素は ${min} 個以上必要です（${result.length} 個）`);
    }
    if (max !== undefined && result.length > max) {
      this.fail(node, `子の要素は最大 ${max} 個です（${result.length} 個）`);
    }
    return result;
  }

  slot<const C extends readonly AnyHostComponent[]>(
    node: HostNode,
    name: string,
    allowed: C,
  ): HostOutput<C[number]> {
    const items = (node.slots[name] ?? []).filter(
      (item) => item.kind === "host" || item.value.trim() !== "",
    );
    const [item] = items;
    if (items.length !== 1 || item === undefined) {
      this.fail(node, `${name} には要素を 1 つだけ指定してください（${items.length} 個）`);
    }
    if (item.kind === "text") {
      this.fail(node, `${name} に文字列は指定できません`);
    }
    return this.#serializeAllowed(item, node, definitionsOf(allowed));
  }

  text(node: HostNode): string {
    return node.children
      .map((child) => {
        if (child.kind === "host") {
          this.fail(child, `${node.definition.name} の子には文字列しか置けません`);
        }
        return child.value;
      })
      .join("");
  }

  markdown(node: HostNode): string {
    return node.children
      .map((child) => {
        if (child.kind === "host") {
          this.fail(child, `${node.definition.name} の子には文字列しか置けません`);
        }
        return child.markdown ? child.value : escapeMarkdown(child.value);
      })
      .join("");
  }

  customId(node: HostNode, event: string): string {
    const id = this.#options.customId(node, event);
    if (id.length < 1 || id.length > MAX_CUSTOM_ID_LENGTH) {
      this.fail(node, `custom_id は 1〜${MAX_CUSTOM_ID_LENGTH} 文字です（${id.length} 文字）`);
    }
    return id;
  }

  fail(node: HostNode, message: string): never {
    throw new DisactError(message, node.path);
  }

  /**
   * 子が allowed のいずれかであることを確かめてシリアライズする。
   */
  #serializeAllowed<Out>(
    child: HostNode,
    parent: HostNode,
    definitions: readonly HostDefinition<never, Out>[],
  ): Out {
    const definition = definitions.find((candidate) => candidate === child.definition);
    if (definition === undefined) {
      const names = definitions.map((candidate) => candidate.name).join(" / ");
      this.fail(
        child,
        `${parent.definition.name} の中には ${child.definition.name} を置けません（置けるのは ${names}）`,
      );
    }
    return this.serializeNode(child, definition);
  }
}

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
  }
  return count;
};
