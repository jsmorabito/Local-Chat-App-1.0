import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Tauri expects a fixed dev-server port and serves the built files from dist/.
export default defineConfig({
  plugins: [svelte()],
  // Shared packages are used from source, so the app never depends on a stale build.
  resolve: {
    alias: {
      "@local-chat/chat-format": fileURLToPath(
        new URL("../../packages/chat-format/src/index.ts", import.meta.url),
      ),
      "@local-chat/providers": fileURLToPath(
        new URL("../../packages/providers/src/index.ts", import.meta.url),
      ),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
  },
});
