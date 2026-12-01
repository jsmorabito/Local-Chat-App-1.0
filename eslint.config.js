import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/src-tauri/target/**",
      "fixtures/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // Shared packages run in the Obsidian plugin too, including on mobile, so no Node or
    // Tauri APIs (docs/decisions.md D8).
    files: ["packages/*/src/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["node:*"], message: "Shared packages must not use Node APIs (D8)." },
            { group: ["@tauri-apps/*"], message: "Shared packages must not use Tauri APIs (D8)." },
          ],
          paths: ["fs", "path", "os", "crypto", "buffer", "process", "child_process", "url"].map(
            (name) => ({ name, message: "Shared packages must not use Node APIs (D8)." }),
          ),
        },
      ],
      "no-restricted-globals": [
        "error",
        { name: "Buffer", message: "Use Uint8Array (D8)." },
        { name: "process", message: "Shared packages must not use Node APIs (D8)." },
        { name: "require", message: "Use ESM imports." },
      ],
    },
  },
  {
    // Example widgets are plain browser scripts; `host` comes from their host.js.
    files: ["examples/widgets/**/*.js"],
    languageOptions: { globals: { ...globals.browser, host: "readonly" } },
  },
  {
    files: ["scripts/**", "**/*.config.{js,ts,mjs}"],
    languageOptions: { globals: globals.node },
  },
  prettier,
);
