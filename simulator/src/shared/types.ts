// シミュレータのサーバーとブラウザの UI でやり取りするデータの型
import type { SimLatency } from "./action.ts";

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

/** メッセージの添付ファイル */
export interface SimAttachment {
  readonly id: string;
  readonly filename: string;
  readonly description: string | undefined;
  readonly size: number;
  readonly contentType: string;
  /** シミュレータが配信する URL（/attachments/<id>/<ファイル名>） */
  readonly url: string;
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
  /**
   * Components V2 のコンポーネント（Discord の JSON そのまま）。
   * Discord と同じく、`attachment://<ファイル名>` は添付ファイルの URL に置き換える
   */
  readonly components: readonly unknown[];
  /** 添付ファイル */
  readonly attachments: readonly SimAttachment[];
  /** 本人にだけ見えるメッセージなら、そのユーザーの ID */
  readonly ephemeralTo: string | undefined;
  /**
   * 本人にだけ見えるメッセージを、本人が閉じたか。
   * Discord と同じく表示から消すだけで、Bot からの編集は引き続き成功する
   */
  readonly dismissed: boolean;
  /**
   * ユーザー ID ごとの、Bot が応答しなかった理由（署名の検証の失敗など）。
   * Discord と同じく、操作したユーザーにだけ見せ、次の操作が成功したら消す
   */
  readonly failures: Readonly<Record<string, string>>;
  /** 最後に編集された時刻。defer した応答を最初に埋めたときは編集に数えない */
  readonly editedAt: number | undefined;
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
  /** 送信して Bot の応答を待っているか。Discord と同じく、応答が返るまで modal を閉じない */
  readonly submitting: boolean;
}

/** Bot とのやり取りの記録 */
export interface SimLogEntry {
  readonly id: number;
  readonly time: number;
  /** "→" は Bot への送信、"←" は Bot からの応答や API 呼び出し */
  readonly direction: "→" | "←";
  readonly summary: string;
  readonly payload: unknown;
  /** どの interaction に関するものか（interaction の token）。コマンドの登録などは undefined */
  readonly interactionId: string | undefined;
  /** HTTP のステータス。送信に失敗したときは undefined */
  readonly status: number | undefined;
  /** Bot が応答するまでにかかった時間 */
  readonly durationMs: number | undefined;
  /** シミュレータが入れた遅延（interaction の配送か API の応答） */
  readonly delayMs: number;
  /** 失敗を表す記録か（4xx・5xx の応答、送信の失敗、未対応の API など） */
  readonly error: boolean;
}

/** UI からの 1 回の操作で Bot とやり取りした interaction */
export interface SimInteraction {
  readonly id: string;
  readonly kind: "command" | "component" | "modal";
  /** 操作の内容（"/counter" など） */
  readonly label: string;
  readonly userId: string;
  readonly channelId: string;
  /** 操作した部品の custom_id（部品の操作のとき） */
  readonly customId: string | undefined;
  /**
   * Bot の最初の応答（defer を含む）を待っているか。
   * Discord と同じく、待っている間は押した部品を読み込み中にし、コマンドは「送信中」と表示する
   */
  readonly pending: boolean;
  /** 操作した、または応答で作られた・編集されたメッセージ */
  readonly messageIds: readonly string[];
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
  /** 本物の Discord のような遅延の設定 */
  readonly latency: SimLatency;
  /** ログに残っている interaction（ID ごと） */
  readonly interactions: Readonly<Record<string, SimInteraction>>;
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

export type { SimAction, SimDelayRange, SimLatency, SimModalValue } from "./action.ts";
