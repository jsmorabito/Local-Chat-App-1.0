/// <reference types="node" />
// Reads tokens.css from disk: Vitest's CSS handling turns `?raw` CSS imports into "" in tests
// (the app's Vite build reads them normally).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { groupOf, parseTokens } from "./tokens";

const css = readFileSync(new URL("../styles/tokens.css", import.meta.url), "utf8");

const { light, darkSystem, darkExplicit } = parseTokens(css);
const names = (ts: { name: string }[]) => ts.map((t) => t.name);

describe("design tokens", () => {
  it("define every category the build plan asks for", () => {
    const groups = new Set(light.map((t) => groupOf(t.name)));
    for (const g of ["color", "font", "space", "radius", "shadow"]) expect(groups).toContain(g);
    expect(names(light)).toEqual(
      expect.arrayContaining([
        "--font-sans",
        "--font-mono",
        "--font-size-md",
        "--line-height-normal",
      ]),
    );
    expect(light.filter((t) => groupOf(t.name) === "other")).toEqual([]);
  });

  it("have no duplicates", () => {
    expect(new Set(names(light)).size).toBe(light.length);
  });

  it("redefine every colour and shadow for dark mode", () => {
    const themed = names(light).filter(
      (n) => n.startsWith("--color-") || n.startsWith("--shadow-"),
    );
    expect(names(darkSystem).sort()).toEqual(themed.sort());
  });

  it("keep the system and explicit dark themes identical", () => {
    expect(darkExplicit).toEqual(darkSystem);
  });

  it("only override themed tokens in dark mode", () => {
    for (const t of darkSystem) expect(t.name).toMatch(/^--(color|shadow)-/);
  });

  it("use a 4px spacing scale", () => {
    for (const t of light.filter((t) => t.name.startsWith("--space-"))) {
      const n = Number(t.name.slice("--space-".length));
      expect(t.value).toBe(n === 0 ? "0" : `${n * 0.25}rem`);
    }
  });
});
