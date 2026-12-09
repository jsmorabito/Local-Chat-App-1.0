// The order you gave the Tasks view's rows by dragging them. It is kept on this computer, by
// each row's key, and only decides the order within a day's section; rows you haven't placed
// come after the ones you have, in the usual order.
const STORAGE_KEY = "local-chat.task-order";
/** The most keys kept; the oldest placements are dropped first. */
const MAX_KEPT = 500;

export function loadOrder(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

export function saveOrder(order: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(order));
  } catch {
    // The order is a convenience; not being able to keep it is not worth an error.
  }
}

/** The order with one section's keys, in their new order, put at the end. */
export function withSection(order: string[], keys: string[]): string[] {
  const moved = new Set(keys);
  return [...order.filter((k) => !moved.has(k)), ...keys].slice(-MAX_KEPT);
}

/** The rows with the placed ones first, as placed; the rest follow in the order they came. */
export function placed<T>(rows: T[], keyOf: (row: T) => string, order: string[]): T[] {
  const at = new Map(order.map((k, i) => [k, i]));
  const mine = rows.filter((r) => at.has(keyOf(r)));
  const rest = rows.filter((r) => !at.has(keyOf(r)));
  mine.sort((a, b) => at.get(keyOf(a))! - at.get(keyOf(b))!);
  return [...mine, ...rest];
}
