import { describe, expect, it } from "vitest";
import { ICONS, hasIcon, iconSvg } from "./icons";

// Every source file of the app, as text, to find the icon names it asks for.
const sources = import.meta.glob(["../**/*.svelte", "../**/*.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("icons", () => {
  it("has every icon the app names in a template", () => {
    const missing: string[] = [];
    let found = 0;
    for (const [file, text] of Object.entries(sources)) {
      if (file.endsWith(".test.ts")) continue;
      for (const m of text.matchAll(/<Icon\s+name="([^"]+)"/g)) {
        found += 1;
        if (!hasIcon(m[1]!)) missing.push(`${file}: ${m[1]}`);
      }
      for (const m of text.matchAll(/iconSvg\(\s*"([^"]+)"/g)) {
        found += 1;
        if (!hasIcon(m[1]!)) missing.push(`${file}: ${m[1]}`);
      }
    }
    expect(found).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });

  it("holds only shapes an icon is drawn from", () => {
    const tags = new Set(["path", "circle", "rect", "line", "polyline", "polygon", "ellipse"]);
    for (const [name, nodes] of Object.entries(ICONS)) {
      expect(nodes.length, name).toBeGreaterThan(0);
      for (const [tag] of nodes) expect(tags.has(tag), `${name}: ${tag}`).toBe(true);
    }
  });

  it("draws an icon as an SVG string for places that build HTML", () => {
    const svg = iconSvg("check", "chip-icon");
    expect(svg).toContain('class="chip-icon"');
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).toContain(ICONS.check[0]![1].d);
  });

  // Art and animation, not icons: orbs, typing and voice animations, the waveform bars.
  const DRAWN = new Set([
    "ActionWindow.svelte",
    "Composer.svelte",
    "GlassOrb.svelte",
    "HorseOrb.svelte",
    "Icon.svelte",
    "SpinningSolid.svelte",
    "Thinking.svelte",
    "TypingDots.svelte",
  ]);

  it("draws no UI icon by hand", () => {
    const offenders = Object.entries(sources)
      .filter(([file, text]) => file.endsWith(".svelte") && /<svg\b/.test(text))
      .map(([file]) => file.split("/").pop()!)
      .filter((name) => !DRAWN.has(name));
    expect(offenders, "use <Icon name=...> (lib/icons.ts) instead of an inline <svg>").toEqual([]);
  });
});
