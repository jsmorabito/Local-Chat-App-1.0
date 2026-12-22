// What you picked last time for the same letters, so it ranks first. Kept on this computer, in
// the launcher window's own storage.

const KEY = "launcher-picks";
const KEEP = 200;

function read(): [string, string][] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? (stored as [string, string][]) : [];
  } catch {
    return [];
  }
}

export function remember(query: string, row: string): void {
  // File paths stay in memory only.
  if (row.startsWith("file:")) return;
  const q = query.trim().toLowerCase();
  const rest = read().filter(([old]) => old !== q);
  try {
    localStorage.setItem(KEY, JSON.stringify([[q, row], ...rest].slice(0, KEEP)));
  } catch {
    // Full or unavailable storage only means nothing is remembered.
  }
}

/** The row you picked last time for `query`, if any. */
export function picked(query: string): string | undefined {
  const q = query.trim().toLowerCase();
  return read().find(([old]) => old === q)?.[1];
}

/** `rows` with the one you picked for `query` moved to the front. */
export function promote<T extends { key: string }>(query: string, rows: T[]): T[] {
  const last = picked(query);
  const found = rows.find((row) => row.key === last);
  return found ? [found, ...rows.filter((row) => row !== found)] : rows;
}
