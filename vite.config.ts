import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// Two pages: the landing page at / and the app at /app/.
export default defineConfig({
  plugins: [react()],
  // @solana/web3.js expects Node's `global` and `Buffer` (set in src/main.tsx).
  define: { global: "globalThis" },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: { main: resolve(__dirname, "index.html"), app: resolve(__dirname, "app/index.html"), close: resolve(__dirname, "close/index.html") } },
  },
  optimizeDeps: { esbuildOptions: { target: "es2022" } },
  server: { watch: { ignored: ["**/program/**", "**/.localnet/**"] } },
});
