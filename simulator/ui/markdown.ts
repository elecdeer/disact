import type { SimState } from "../src/shared/types.ts";

/**
 * HTML の特殊文字をエスケープする。
 */
const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * Discord の Markdown のうち、よく使う書式だけを HTML にする（シミュレータの表示用の簡易版）。
 * 先に HTML をエスケープしてから書式を当てるので、Bot の出力に HTML が含まれても実行されない。
 */
export const renderMarkdown = (source: string, state: SimState): string => {
  const placeholders: string[] = [];
  const keep = (html: string): string => {
    placeholders.push(html);
    return `\uE000${placeholders.length - 1}\uE000`;
  };

  let text = source
    // コードブロックとインラインコードは、中身に書式を当てない
    .replace(/```(?:\w*\n)?([\s\S]*?)```/g, (_, code: string) =>
      keep(`<pre>${escapeHtml(code)}</pre>`),
    )
    .replace(/`([^`\n]+)`/g, (_, code: string) => keep(`<code>${escapeHtml(code)}</code>`))
    // バックスラッシュでエスケープされた記号は、そのままの文字として表示する
    .replace(/\\([^0-9A-Za-z\s])/g, (_, char: string) => keep(escapeHtml(char)))
    // メンションとチャンネル
    .replace(/<@!?(\d+)>/g, (_, id: string) => {
      const user = state.users.find((item) => item.id === id);
      return keep(`<span class="mention">@${escapeHtml(user?.globalName ?? id)}</span>`);
    })
    .replace(/<@&(\d+)>/g, (_, id: string) => {
      const role = state.roles.find((item) => item.id === id);
      return keep(`<span class="mention">@${escapeHtml(role?.name ?? id)}</span>`);
    })
    .replace(/<#(\d+)>/g, (_, id: string) => {
      const channel = state.channels.find((item) => item.id === id);
      return keep(`<span class="mention">#${escapeHtml(channel?.name ?? id)}</span>`);
    })
    .replace(/<t:(\d+)(?::\w)?>/g, (_, seconds: string) =>
      keep(
        `<span class="timestamp">${new Date(Number(seconds) * 1000).toLocaleString("ja-JP")}</span>`,
      ),
    );

  text = escapeHtml(text);
  const lines = text.split("\n").map((line) => {
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading !== null)
      return `<div class="h${heading[1]?.length ?? 1}">${heading[2] ?? ""}</div>`;
    if (line.startsWith("-# ")) return `<div class="subtext">${line.slice(3)}</div>`;
    if (line.startsWith("&gt; ")) return `<div class="quote">${line.slice(5)}</div>`;
    if (/^[-*] /.test(line)) return `<div class="list">• ${line.slice(2)}</div>`;
    return `<div>${line === "" ? "&nbsp;" : line}</div>`;
  });
  return lines
    .join("")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(.+?)__/g, "<u>$1</u>")
    .replace(/(?<![\w*])\*([^*]+?)\*(?![\w*])/g, "<em>$1</em>")
    .replace(/(?<!\w)_([^_]+?)_(?!\w)/g, "<em>$1</em>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\|\|(.+?)\|\|/g, '<span class="spoiler">$1</span>')
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noreferrer">$1</a>',
    )
    .replace(/\uE000(\d+)\uE000/g, (_, index: string) => placeholders[Number(index)] ?? "");
};
