import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { disactSimulator } from "./src/server/plugin.ts";

const port = Number(process.env.PORT ?? 4567);

// UI は Vite で配信し、Discord API のモックと RPC はプラグインとして同じサーバーで動かす
export default defineConfig({
  root: "ui",
  plugins: [
    react(),
    tailwindcss(),
    disactSimulator({
      botUrl: process.env.BOT_URL ?? "http://localhost:8787/",
      keyPath: process.env.KEY_PATH ?? ".disact-simulator/key.pem",
    }),
  ],
  // Bot に設定する DISCORD_API_BASE_URL が変わらないよう、ポートは固定する
  server: { port, strictPort: true },
  preview: { port, strictPort: true },
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
  },
});
