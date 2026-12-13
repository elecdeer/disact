import type { InteractionHandlerOptions } from "disact";
import { Counter } from "./counter.tsx";

export const commands: InteractionHandlerOptions["commands"] = {
  // コマンドのオプション（引数）は options から型ごとの関数で読む。指定されなければ undefined
  counter: (_, { reply, options }) => reply(Counter, { initial: options.integer("initial") ?? 0 }),
  // 処理が遅れて defer したときも本人にだけ見せるよう、ephemeral を定義にも書く
  secret: {
    handle: (_, { reply }) => reply(Counter, { initial: 0 }, { ephemeral: true }),
    ephemeral: true,
  },
};
