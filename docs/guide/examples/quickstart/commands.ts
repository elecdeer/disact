import { ApplicationCommandOptionType, ApplicationCommandType } from "discord-api-types/v10";
import type { InteractionHandlerOptions } from "disact";
import { Counter } from "./counter.tsx";

export const commands: InteractionHandlerOptions["commands"] = {
  counter: (interaction, { reply }) => {
    // コマンドのオプション（引数）は interaction.data.options から読む
    const option =
      interaction.data.type === ApplicationCommandType.ChatInput
        ? interaction.data.options?.find((o) => o.name === "initial")
        : undefined;
    const initial = option?.type === ApplicationCommandOptionType.Integer ? option.value : 0;
    return reply(Counter, { initial });
  },
  // 処理が遅れて defer したときも本人にだけ見せるよう、ephemeral を定義にも書く
  secret: {
    handle: (_, { reply }) => reply(Counter, { initial: 0 }, { ephemeral: true }),
    ephemeral: true,
  },
};
