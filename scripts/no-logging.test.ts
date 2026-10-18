// Security review (build plan task 9.4): nothing in the app or the shared packages writes to a
// log, so secrets (API keys, MCP header and environment values, chat text) can't reach one.
// A new logging call must be added to ALLOWED with a reason, and must not print secrets.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIRS = [
  "apps/desktop/src",
  "apps/desktop/src-tauri/src",
  "packages/chat-format/src",
  "packages/providers/src",
];

/** file → the logging lines allowed in it, each with why it's safe. */
const ALLOWED: Record<string, { line: string; why: string }[]> = {
  "apps/desktop/src-tauri/src/lib.rs": [
    {
      line: 'eprintln!("{e}");',
      why: "the file watcher failed to start: a path and an OS error, no secrets",
    },
  ],
};

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|svelte|rs)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

/** Source without its Rust test module (everything from `#[cfg(test)]` on). */
function liveCode(text: string, file: string): string {
  if (!file.endsWith(".rs")) return text;
  const i = text.indexOf("#[cfg(test)]");
  return i === -1 ? text : text.slice(0, i);
}

const LOGGING =
  /\bconsole\.(log|info|warn|error|debug|trace)\s*\(|\b(e?println|e?print|dbg)!\s*\(|\b(log|tracing)::(info|warn|error|debug|trace)!/;

describe("no logging in app code", () => {
  it("has no logging calls except the allowed ones", () => {
    const found: string[] = [];
    for (const dir of DIRS) {
      for (const file of files(join(ROOT, dir))) {
        const rel = relative(ROOT, file);
        const allowed = ALLOWED[rel] ?? [];
        liveCode(readFileSync(file, "utf8"), file)
          .split("\n")
          .forEach((line, i) => {
            if (!LOGGING.test(line)) return;
            if (allowed.some((a) => line.trim() === a.line)) return;
            found.push(`${rel}:${i + 1}: ${line.trim()}`);
          });
      }
    }
    expect(found).toEqual([]);
  });

  it("still finds logging calls (the check isn't vacuous)", () => {
    for (const s of [
      'console.log("x")',
      '  println!("{key}")',
      'eprintln!("x")',
      "dbg!(x)",
      'log::info!("x")',
    ])
      expect(LOGGING.test(s), s).toBe(true);
    expect(LOGGING.test("// consoled")).toBe(false);
  });
});
