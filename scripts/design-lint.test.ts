// The "no raw style values outside tokens.css" rule (build plan task 2.2) must actually fire.
import { fileURLToPath } from "node:url";
import stylelint from "stylelint";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

async function lint(code: string, file: string) {
  const result = await stylelint.lint({
    code,
    codeFilename: `${ROOT}${file}`,
    configBasedir: ROOT,
  });
  return result.results[0]!.warnings.map((w) => w.rule);
}

describe("design-token lint rule", () => {
  it.each([
    ["hex colour", ".a { color: #ff0000; }"],
    ["named colour", ".a { background: red; }"],
    ["rgb()", ".a { color: rgb(1 2 3); }"],
    ["raw padding", ".a { padding: 12px; }"],
    ["raw margin shorthand", ".a { margin: 0 8px; }"],
    ["raw font size", ".a { font-size: 14px; }"],
    ["raw font family", ".a { font-family: Arial; }"],
    ["raw font weight", ".a { font-weight: bold; }"],
    ["raw radius", ".a { border-radius: 6px; }"],
    ["raw shadow", ".a { box-shadow: 0 1px 2px black; }"],
    ["raw border colour in shorthand", ".a { border: 1px solid #ccc; }"],
    ["raw gap", ".a { gap: 10px; }"],
    // Sizes, positions, layering and timing too (task 9.6), so the design can be redone in
    // tokens.css alone.
    ["raw width", ".a { width: 240px; }"],
    ["raw max-height", ".a { max-height: 12rem; }"],
    ["raw position", ".a { top: 3px; }"],
    ["raw z-index", ".a { z-index: 5; }"],
    ["raw transition", ".a { transition: opacity 120ms; }"],
  ])("rejects a %s in CSS", async (_name, code) => {
    expect(await lint(code, "apps/desktop/src/x.css")).not.toEqual([]);
  });

  it("rejects raw values in a Svelte style block and in inline style attributes", async () => {
    const svelte = `<div style="padding: 4px; color: #333">x</div>\n<style>\n  .b { margin: 1rem; }\n</style>`;
    const warnings = await lint(svelte, "apps/desktop/src/X.svelte");
    expect(warnings.length).toBeGreaterThanOrEqual(3);
  });

  it("accepts tokens, zero, keywords and calc() over tokens", async () => {
    const ok = `.a {
      color: var(--color-text);
      background: var(--color-surface);
      padding: var(--space-2) var(--space-4);
      margin: 0 auto;
      border: var(--border-width) solid var(--color-border);
      border-radius: var(--radius-md);
      box-shadow: var(--shadow-sm);
      font: inherit;
      gap: calc(var(--space-2) * 2);
      outline: none;
      width: 100%;
      height: auto;
      max-width: var(--size-content-max);
      min-width: 0;
    }`;
    expect(await lint(ok, "apps/desktop/src/ok.css")).toEqual([]);
  });

  it("allows raw values only in tokens.css", async () => {
    expect(
      await lint(
        ":root { --color-x: #ff0000; --space-x: 4px; }",
        "apps/desktop/src/styles/tokens.css",
      ),
    ).toEqual([]);
  });
});
