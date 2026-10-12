import type { APIMessageComponent } from "discord-api-types/v10";
import { createHost } from "../host.ts";

export interface RawProps {
  /** そのまま出力するコンポーネントの JSON */
  readonly component: APIMessageComponent;
}

/**
 * コンポーネントの JSON をそのまま差し込む。
 * disact がまだ対応していない Discord の部品を使うための逃げ道で、中身は検証しない。
 */
export const Raw = createHost<RawProps, never>({
  name: "Raw",
  serialize(node) {
    // 出力の型を never にして、置いた先の親の出力型を広げないようにしている。
    // JSON が置き場所として正しいかどうかは使う側の責任になる
    return node.props.component as never;
  },
});
