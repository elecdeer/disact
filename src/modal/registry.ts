import type { APIModalSubmitInteraction, APIUser } from "discord-api-types/v10";
import type { DisactNode } from "../core/element.ts";
import type { JsonValue } from "../core/json.ts";

/** onSubmit に渡される補助情報 */
export interface ModalSubmitContext {
  /** 入力値を受け付けず、理由を操作したユーザーにだけ表示する */
  readonly reject: (message: string) => never;
  /** submit したユーザー */
  readonly user: APIUser;
  readonly interaction: APIModalSubmitInteraction;
}

/**
 * reject で投げられ、dispatch で受け止める。
 */
export class ModalRejection extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModalRejection";
  }
}

/** 描画中に useModal が登録する情報。props や values の型は useModal の中で扱い、ここでは型を消す */
export interface ModalEntry {
  /** open で渡された props。開いていなければ null */
  readonly pending: JsonValue | null;
  /** modal の中身を描画する */
  readonly render: (props: JsonValue) => DisactNode | Promise<DisactNode>;
  /** 値を検証し、onSubmit を呼ぶ */
  readonly submit: (
    values: Readonly<Record<string, unknown>>,
    props: JsonValue,
    context: ModalSubmitContext,
  ) => Promise<void>;
  /** 開いている状態を解除する */
  readonly clear: () => void;
}

/** 1 回の dispatch の間に、useModal の登録と open の要求を集める */
export interface ModalRegistry {
  readonly entries: Map<string, ModalEntry>;
  /** open を要求した useModal の ID */
  openRequest: string | undefined;
}

/**
 * ModalRegistry を作る。
 */
export const createModalRegistry = (): ModalRegistry => ({
  entries: new Map(),
  openRequest: undefined,
});
