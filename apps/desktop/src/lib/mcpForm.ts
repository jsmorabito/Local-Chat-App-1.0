// Parsing the Settings › MCP form (task 6.1c). Rust checks everything again.

/** One argument per line; blank lines dropped. */
export function parseArgs(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/** `NAME=value` per line, for environment variables. */
export function parseEnv(text: string): { values: Record<string, string>; error: string | null } {
  const values: Record<string, string> = {};
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) return { values, error: `Line ${i + 1}: use NAME=value` };
    values[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return { values, error: null };
}

/** `Name: value` per line, for headers. */
export function parseHeaders(text: string): {
  values: Record<string, string>;
  error: string | null;
} {
  const values: Record<string, string> = {};
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) return { values, error: `Line ${i + 1}: use Name: value` };
    values[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return { values, error: null };
}
