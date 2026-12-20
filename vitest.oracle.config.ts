import { defineConfig } from "vite-plus";

// oracle のファイルだけを読む設定。gap check（oracle-gaps）は test.projects を持つ設定を扱えないので、
// vite.config.ts とは別にする
export default defineConfig({
  // gap check は oracle のファイルを "." で始まる名前に写して動かす。tsconfig の include は
  // "." で始まるファイルに当たらず jsxImportSource が効かないので、ここでも指定する
  oxc: { jsx: { runtime: "automatic", importSource: "#disact" } },
  test: {
    include: ["src/**/*oracle*.test.{ts,tsx}"],
  },
});
