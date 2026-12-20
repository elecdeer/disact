import { createElement, type DisactElement, type FunctionComponent } from "./element.ts";
import type { ComponentEvent } from "./event.ts";

/** ツリー上の位置の1段分 */
export interface PathSegment {
  /** エラーメッセージ用の名前（コンポーネント名） */
  readonly name: string;
  /** 兄弟の中での識別子。key があれば `k:<key>`（key の `%` と `/` はエスケープする）、無ければ位置 */
  readonly id: string;
}

export type NodePath = readonly PathSegment[];

/** 描画結果の文字列 */
export interface TextNode {
  readonly kind: "text";
  readonly value: string;
  /** true なら value はそのまま Markdown として出力してよい */
  readonly markdown: boolean;
}

/** 描画結果の host 要素 */
export interface HostNode<P = unknown> {
  readonly kind: "host";
  readonly definition: HostDefinition<P, unknown>;
  readonly props: P;
  readonly children: readonly RenderedNode[];
  /** children 以外で要素を受け取る props（Section の accessory など）の描画結果 */
  readonly slots: Readonly<Record<string, readonly RenderedNode[]>>;
  readonly path: NodePath;
}

/**
 * Suspense の描画結果。中身の描画が間に合わなかった間は fallback を表示し、
 * 中身ができたら content に入れて差し替える。
 */
export interface SuspenseNode {
  readonly kind: "suspense";
  readonly path: NodePath;
  readonly fallback: readonly RenderedNode[];
  /** 中身の描画結果。まだできていなければ undefined */
  content: readonly RenderedNode[] | undefined;
}

export type RenderedNode = HostNode | TextNode | SuspenseNode;

/** Suspense を展開した後の、host 要素と文字列だけのノード */
export type PlainNode = HostNode | TextNode;

/**
 * Suspense のノードを、中身ができていれば中身、まだなら fallback に展開する。
 */
export const expandSuspense = (nodes: readonly RenderedNode[]): PlainNode[] =>
  nodes.flatMap((node) =>
    node.kind === "suspense" ? expandSuspense(node.content ?? node.fallback) : [node],
  );

/** 個数の制約 */
export interface CountRange {
  readonly min?: number;
  readonly max?: number;
}

/** host のシリアライズ処理に渡される補助関数群 */
export interface SerializeContext {
  /** 子をシリアライズする。allowed 以外の要素や文字列が子にあればエラー */
  children<const C extends readonly AnyHostComponent[]>(
    node: HostNode,
    allowed: C,
    range?: CountRange,
  ): HostOutput<C[number]>[];
  /** slot の要素をシリアライズする。0個か2個以上ならエラー */
  slot<const C extends readonly AnyHostComponent[]>(
    node: HostNode,
    name: string,
    allowed: C,
  ): HostOutput<C[number]>;
  /** 子の文字列をエスケープせずに連結する（ボタンのラベルなど） */
  text(node: HostNode): string;
  /** 子の文字列を Markdown として連結する。通常の文字列はエスケープする */
  markdown(node: HostNode): string;
  /** interaction を受け取るための custom_id を払い出す */
  customId(node: HostNode, event: string): string;
  /** 位置つきの検証エラーを投げる */
  fail(node: HostNode, message: string): never;
}

/** host が受け取る interaction のイベント */
export interface HostEvent {
  /** handler を受け取る props の名前 */
  readonly prop: string;
  /** handler に渡す引数を作る */
  readonly args: (event: ComponentEvent) => readonly unknown[];
}

/** host 要素の振る舞いの定義 */
/** TextDisplay の中で、書式の要素を Markdown にするときに渡す */
export interface MarkdownContext {
  /** この要素の書き出し位置が行頭か */
  readonly atLineStart: boolean;
  /** 子を Markdown にする。文字列はエスケープし、書式の要素はその規則で書き出す */
  render(nodes: readonly RenderedNode[], atLineStart: boolean): string;
  /** 子の文字列をエスケープせずに連結する（コードなど）。要素があればエラー */
  text(node: HostNode): string;
  /** 位置つきの検証エラーを投げる */
  fail(node: HostNode, message: string): never;
}

export interface HostDefinition<P, Out> {
  readonly name: string;
  /** 要素を受け取る children 以外の props 名 */
  readonly slots?: readonly string[];
  /** 受け取るイベント。キーは SerializeContext.customId に渡すイベント名 */
  readonly events?: Readonly<Record<string, HostEvent>>;
  // メソッド記法にしているのは、引数の型を双変にして HostDefinition<never, Out> へ代入できるようにするため
  serialize(node: HostNode<P>, context: SerializeContext): Out;
  /** TextDisplay の中に置ける書式の要素なら、Markdown への書き出し方 */
  markdown?(node: HostNode<P>, context: MarkdownContext): string;
}

// WeakMap で関数に紐づけると、disact が 2 重に読み込まれたときに片方の host をもう片方が host と認識できないので、
// Symbol.for のキーで関数自身に持たせる
const HOST_DEFINITION: unique symbol = Symbol.for("disact.host");

/**
 * Discord の部品を表すコンポーネント。
 * JSX では通常のコンポーネントと同じように使えるが、レンダラーが直接扱う。
 */
export type HostComponent<P, Out = unknown> = ((props: P) => DisactElement) & {
  readonly [HOST_DEFINITION]: HostDefinition<P, Out>;
};

/** props の型を問わない host コンポーネント */
export type AnyHostComponent = HostComponent<never, unknown>;

/** host コンポーネントのシリアライズ結果の型 */
export type HostOutput<C> =
  C extends HostComponent<never, unknown>
    ? C[typeof HOST_DEFINITION] extends HostDefinition<never, infer Out>
      ? Out
      : never
    : never;

/**
 * host コンポーネントを定義する。
 */
export const createHost = <P extends object, Out>(
  definition: HostDefinition<P, Out>,
): HostComponent<P, Out> => {
  // Object.assign は render 自身に書き足して返すので、要素の type は返す関数と同じものになる
  const render = (props: P): DisactElement => createElement(render, props, null);
  Object.defineProperty(render, "name", { value: definition.name });
  return Object.assign(render, { [HOST_DEFINITION]: definition });
};

/**
 * コンポーネントが host かどうかを判定する。
 */
const isHostComponent = (type: FunctionComponent<never>): type is AnyHostComponent =>
  // 値を HOST_DEFINITION のキーで持たせるのは createHost だけ
  HOST_DEFINITION in type;

/**
 * コンポーネントが host なら、その定義を返す。
 */
export const getHostDefinition = (
  type: FunctionComponent<never>,
): HostDefinition<unknown, unknown> | undefined => {
  return isHostComponent(type) ? type[HOST_DEFINITION] : undefined;
};
