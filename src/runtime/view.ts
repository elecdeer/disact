import type { FunctionComponent } from "../core/element.ts";
import type { ComponentEvent } from "../core/event.ts";
import type { RequireJson } from "../core/json.ts";
import { assertViewIdentity } from "./custom-id.ts";

/**
 * 誰が view を操作できるか。
 * - "invoker": メッセージを作ったコマンドを実行した本人だけ（コマンドへの応答でないメッセージは誰でも）
 * - "anyone": 誰でも
 * - 関数: true を返したユーザーだけ。文字列を返すと、その文字列を拒否のメッセージにして拒否する
 */
export type ViewAccess = "invoker" | "anyone" | ((event: ComponentEvent) => boolean | string);

export interface ViewOptions {
  /** custom_id に入れる名前。英数字・_・- の 1〜32 文字 */
  readonly name: string;
  /**
   * 描画の互換性のバージョン。ツリーの構造や state の形を変えたら上げる。
   * 違うバージョンで送ったメッセージを操作すると「期限切れ」として扱う。省略時は "0"
   */
  readonly version?: string;
  /** 省略時は "invoker" */
  readonly access?: ViewAccess;
  /**
   * props と state の保存先。省略時は "inline"
   * - "inline": custom_id に埋め込む。外部のストレージは要らないが、収まらなければエラーになる
   * - "store": createDisact の store（Durable Object など）に保存し、custom_id には参照だけを入れる
   */
  readonly storage?: ViewStorage;
}

/** view の props と state の保存先 */
export type ViewStorage = "inline" | "store";

/** interaction をまたいで描画し直せるメッセージの単位 */
export interface ViewDefinition<P extends object> {
  readonly name: string;
  readonly version: string;
  readonly access: ViewAccess;
  readonly storage: ViewStorage;
  readonly component: FunctionComponent<P>;
}

/**
 * view を定義する。props は interaction をまたいで保存するので、JSON として保存できる値に限る。
 *
 * @example
 * export const Counter = defineView("counter", (props: { initial: number }) => { ... });
 */
export const defineView = <P extends object>(
  options: string | ViewOptions,
  component: FunctionComponent<P>,
  ..._json: RequireJson<
    P,
    "view の props は JSON として保存できる値（文字列・数値・真偽値・null・配列・オブジェクト）にしてください"
  >
): ViewDefinition<P> => {
  const {
    name,
    version = "0",
    access = "invoker",
    storage = "inline",
  } = typeof options === "string" ? { name: options } : options;
  assertViewIdentity(name, version);
  return { name, version, access, storage, component };
};
