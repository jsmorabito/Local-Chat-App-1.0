// Reads design tokens from tokens.css, so the style guide and tests use the same single source.

export interface Token {
  name: string;
  value: string;
}

export type TokenGroup =
  | "color"
  | "font"
  | "space"
  | "radius"
  | "border"
  | "shadow"
  | "size"
  | "duration"
  | "layer"
  | "opacity"
  | "other";

export const TOKEN_GROUPS: { group: TokenGroup; prefix: string; label: string }[] = [
  { group: "color", prefix: "--color-", label: "Colour" },
  { group: "font", prefix: "--font-", label: "Typography" },
  { group: "font", prefix: "--line-height-", label: "Typography" },
  { group: "space", prefix: "--space-", label: "Spacing" },
  { group: "radius", prefix: "--radius-", label: "Radii" },
  { group: "border", prefix: "--border-", label: "Borders" },
  { group: "shadow", prefix: "--shadow-", label: "Shadows" },
  { group: "size", prefix: "--size-", label: "Sizes" },
  { group: "duration", prefix: "--duration-", label: "Motion" },
  { group: "layer", prefix: "--z-", label: "Layers" },
  { group: "opacity", prefix: "--opacity-", label: "Opacity" },
];

export function groupOf(name: string): TokenGroup {
  return TOKEN_GROUPS.find((g) => name.startsWith(g.prefix))?.group ?? "other";
}

/** Custom properties declared in a CSS block's body, in order. */
export function declarations(body: string): Token[] {
  const out: Token[] = [];
  for (const m of body
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out.push({ name: m[1]!, value: m[2]!.trim().replace(/\s+/g, " ") });
  }
  return out;
}

/** The body of the first rule whose selector matches, from a flat CSS file. */
function blockBody(css: string, selector: RegExp): string | undefined {
  const m = selector.exec(css);
  if (!m) return undefined;
  let depth = 0;
  const start = css.indexOf("{", m.index + m[0].length - 1);
  for (let i = start; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(start + 1, i);
  }
  return undefined;
}

export interface ParsedTokens {
  light: Token[];
  /** Dark tokens from the prefers-color-scheme block. */
  darkSystem: Token[];
  /** Dark tokens from the [data-theme="dark"] block. */
  darkExplicit: Token[];
}

export function parseTokens(css: string): ParsedTokens {
  const light = blockBody(css, /^:root(?:,\s*\.tone-light)?\s*\{/m) ?? "";
  const media = blockBody(css, /@media \(prefers-color-scheme: dark\)\s*\{/) ?? "";
  const darkSystem = blockBody(media, /:root:not\(\[data-theme="light"\]\)\s*\{/) ?? "";
  const darkExplicit =
    blockBody(css, /^:root\[data-theme="dark"\](?:,\s*\.tone-dark)?\s*\{/m) ?? "";
  return {
    light: declarations(light),
    darkSystem: declarations(darkSystem),
    darkExplicit: declarations(darkExplicit),
  };
}
