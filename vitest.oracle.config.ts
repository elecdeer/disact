import { defineConfig } from "vite-plus";

// oracle のファイルだけを読む設定。gap check（oracle-gaps）は test.projects を持つ設定を扱えないので、
// vite.config.ts とは別にする
export default defineConfig({
  test: {
    include: ["src/**/*oracle*.test.{ts,tsx}"],
  },
});
