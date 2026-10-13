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
  /** "thinking" は defer された応答（「考え中…」） */
  readonly status: "ok" | "thinking";
  readonly flags: number;
  readonly content: string | undefined;
  /** Components V2 のコンポーネント（Discord の JSON そのまま） */
  readonly components: readonly unknown[];
  /** 本人にだけ見えるメッセージなら、そのユーザーの ID */
  readonly ephemeralTo: string | undefined;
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

/** modal の入力欄に入れる値 */
export type SimModalValue = string | readonly string[] | boolean | undefined;

/** UI からサーバーへの操作 */
export type SimAction =
  | {
      readonly kind: "command";
      readonly userId: string;
      readonly channelId: string;
      readonly name: string;
    }
  | {
      readonly kind: "component";
      readonly userId: string;
      readonly messageId: string;
      readonly customId: string;
      readonly componentType: number;
      readonly values?: readonly string[];
    }
  | {
      readonly kind: "modal-submit";
      readonly userId: string;
      readonly values: Readonly<Record<string, SimModalValue>>;
    }
  | { readonly kind: "modal-close"; readonly userId: string }
  | { readonly kind: "reset" };
