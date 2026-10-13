import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

// ブラウザの UI のビルド設定。開発時はシミュレータのサーバーがミドルウェアとして使う
export default defineConfig({
  root: "ui",
  plugins: [react()],
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
  },
});
