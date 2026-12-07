import type { DiscordRestOptions } from "./rest.ts";

/**
 * acknowledged が解決するまで、リクエストを送らずに待つ REST の設定を作る。
 * acknowledged が無ければ rest をそのまま返す。
 *
 * Gateway では最初の応答を callback エンドポイントに送るので、それが Discord に届く前に
 * webhook で編集や追加のメッセージを送ると、元のメッセージが無い（404）か、
 * 後から届いた最初の応答で上書きされる。webhook の操作をここで待たせて順序を保つ。
 */
export const waitForAcknowledgement = (
  rest: DiscordRestOptions | undefined,
  acknowledged: Promise<unknown> | undefined,
): DiscordRestOptions | undefined => {
  if (acknowledged === undefined) return rest;
  return {
    ...rest,
    fetch: async (input, init) => {
      await acknowledged;
      return (rest?.fetch ?? fetch)(input, init);
    },
  };
};
