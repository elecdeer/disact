// シミュレータのサーバーとブラウザの UI でやり取りするデータの型

/** シミュレータ上のユーザー */
export interface SimUser {
  readonly id: string;
  readonly username: string;
  readonly globalName: string;
  /** 持っているロールの ID */
  readonly roles: readonly string[];
}

export interface SimRole {
  readonly id: string;
  readonly name: string;
  readonly color: number;
}

export interface SimChannel {
  readonly id: string;
  readonly name: string;
}

/** Bot が登録したスラッシュコマンド */
export interface SimCommand {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

/** チャンネルのメッセージ */
export interface SimMessage {
  readonly id: string;
  readonly channelId: string;
  readonly createdAt: number;
  /**
   * "thinking" は defer された応答（「考え中…」）。
   * "failed" は Bot が応答しなかったことを知らせる、シミュレータが作ったメッセージ
   */
  readonly status: "ok" | "thinking" | "failed";
  readonly flags: number;
  readonly content: string | undefined;
  /** Components V2 のコンポーネント（Discord の JSON そのまま） */
  readonly components: readonly unknown[];
  /** 本人にだけ見えるメッセージなら、そのユーザーの ID */
  readonly ephemeralTo: string | undefined;
  /**
   * ユーザー ID ごとの、Bot が応答しなかった理由（署名の検証の失敗など）。
   * Discord と同じく、操作したユーザーにだけ見せ、次の操作が成功したら消す
   */
  readonly failures: Readonly<Record<string, string>>;
  /** コマンドへの応答なら、実行したユーザーとコマンド名 */
  readonly interaction: { readonly userId: string; readonly commandName: string } | undefined;
}

/** ユーザーに表示中の modal */
export interface SimModal {
  readonly customId: string;
  readonly title: string;
  /** Discord の modal のコンポーネントの JSON そのまま */
  readonly components: readonly unknown[];
  /** modal を開いたボタンを含むメッセージ */
  readonly sourceMessageId: string | undefined;
}

/** Bot とのやり取りの記録 */
export interface SimLogEntry {
  readonly id: number;
  readonly time: number;
  /** "→" は Bot への送信、"←" は Bot からの応答や API 呼び出し */
  readonly direction: "→" | "←";
  readonly summary: string;
  readonly payload: unknown;
}

export interface SimState {
  readonly botUrl: string;
  readonly publicKey: string;
  readonly applicationId: string;
  readonly users: readonly SimUser[];
  readonly roles: readonly SimRole[];
  readonly channels: readonly SimChannel[];
  readonly commands: readonly SimCommand[];
  readonly messages: readonly SimMessage[];
  /** ユーザー ID ごとの、表示中の modal */
  readonly modals: Readonly<Record<string, SimModal>>;
  readonly logs: readonly SimLogEntry[];
}

/** custom_id を読み取った結果 */
export type CustomIdInspection = {
  /** Discord が数える長さ（コードポイントの数）。上限は 100 */
  readonly length: number;
} & (
  | {
      readonly kind: "disact";
      readonly view: string;
      readonly version: string;
      /** handler の位置とイベントのハッシュ（元には戻せない） */
      readonly handler: string;
      readonly payload:
        | {
            readonly storage: "inline";
            /** 埋め込まれた props と state を JSON にしたもの */
            readonly snapshotJson: string;
          }
        | {
            readonly storage: "store";
            /** Bot の StateStore に保存された view の ID */
            readonly instanceId: string;
          };
    }
  /** disact の custom_id の形をしているが読めない（古い形式や壊れたもの） */
  | { readonly kind: "unreadable" }
  /** disact が作ったものではない（modal の入力欄の name など） */
  | { readonly kind: "other" }
);

export type { SimAction, SimModalValue } from "./action.ts";
