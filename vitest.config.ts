import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Compiles .svelte files for component tests (those files opt into jsdom with a comment).
  plugins: [svelte()],
  resolve: {
    ...(process.env.VITEST ? { conditions: ["browser"] } : {}),
    alias: {
      "@local-chat/chat-format": fileURLToPath(
        new URL("./packages/chat-format/src/index.ts", import.meta.url),
      ),
      "@local-chat/providers": fileURLToPath(
        new URL("./packages/providers/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    include: [
      "packages/*/src/**/*.test.ts",
      "packages/*/test/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      "scripts/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/dist/**", "**/src-tauri/**"],
  },
});
