// Whether a surface of one colour wants light or dark text on it, as Safari's toolbar flips its
// controls to suit the page's colour.

/** "light" for a pale surface (dark text), "dark" for a deep one (light text). */
export function toneOf(hex: string): "light" | "dark" {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  // Perceived brightness (ITU-R BT.601), 0 to 255.
  return (r * 299 + g * 587 + b * 114) / 1000 > 140 ? "light" : "dark";
}
