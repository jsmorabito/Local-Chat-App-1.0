// The Dashboard's layout: widgets in a 12-column grid, each a number of columns wide and rows
// tall, in the order they flow. Rearranging moves a tile in that order and resizing changes its
// span; the grid packs the rest, so tiles never overlap and nothing needs collision handling.

export const GRID_COLS = 12;
export const MAX_ROWS = 16;
export const MIN_COLS = 2;
export const MIN_ROWS = 2;

export interface Tile {
  id: string;
  /** Columns wide, MIN_COLS to GRID_COLS. */
  cols: number;
  /** Rows tall, MIN_ROWS to MAX_ROWS. */
  rows: number;
  /** Removed from the grid. Its size is kept for when you add it back. */
  hidden?: boolean;
}

export const DEFAULT_SIZE = { cols: 6, rows: 4 };

const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, Number.isFinite(n) ? Math.round(n) : lo));

export function clampSize(cols: number, rows: number): { cols: number; rows: number } {
  return { cols: clamp(cols, MIN_COLS, GRID_COLS), rows: clamp(rows, MIN_ROWS, MAX_ROWS) };
}

/**
 * The saved layout fitted to the widgets that exist now: ones that are gone are dropped, a
 * widget listed twice keeps its first place, sizes are put back in range, and new widgets go on
 * the end at the default size (or the size they ask for).
 */
export function normalize(
  saved: unknown,
  widgetIds: string[],
  preferred: Record<string, { cols: number; rows: number }> = {},
): Tile[] {
  const known = new Set(widgetIds);
  const seen = new Set<string>();
  const out: Tile[] = [];
  if (Array.isArray(saved)) {
    for (const t of saved) {
      if (typeof t !== "object" || t === null) continue;
      const { id, cols, rows, hidden } = t as Record<string, unknown>;
      if (typeof id !== "string" || !known.has(id) || seen.has(id)) continue;
      seen.add(id);
      const size = clampSize(Number(cols), Number(rows));
      out.push({ id, ...size, ...(hidden === true ? { hidden } : {}) });
    }
  }
  for (const id of widgetIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const size = preferred[id] ?? DEFAULT_SIZE;
    out.push({ id, ...clampSize(size.cols, size.rows) });
  }
  return out;
}

/** The tiles with `id` moved to position `to` (0 is first). Anything out of range is clamped. */
export function move(tiles: Tile[], id: string, to: number): Tile[] {
  const from = tiles.findIndex((t) => t.id === id);
  if (from < 0) return tiles;
  const target = clamp(to, 0, tiles.length - 1);
  if (target === from) return tiles;
  const next = tiles.slice();
  const [tile] = next.splice(from, 1);
  next.splice(target, 0, tile!);
  return next;
}

/** The tiles with `id` set to a new size, kept in range. */
export function resize(tiles: Tile[], id: string, cols: number, rows: number): Tile[] {
  const size = clampSize(cols, rows);
  let changed = false;
  const next = tiles.map((t) => {
    if (t.id !== id || (t.cols === size.cols && t.rows === size.rows)) return t;
    changed = true;
    return { ...t, ...size };
  });
  return changed ? next : tiles;
}

/**
 * The tiles with `id` filling the left half: first in the order, six columns wide and `rows` tall.
 * The grid packs the others beside it.
 */
export function fillLeft(tiles: Tile[], id: string, rows: number): Tile[] {
  return resize(move(tiles, id, 0), id, GRID_COLS / 2, rows);
}

export interface Box {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where a dragged tile should go for a pointer at (x, y): the position of the tile under it, or
 * null when the pointer is over a gap or only over itself, so the order doesn't jitter.
 */
export function indexUnder(
  tiles: Tile[],
  boxes: Box[],
  draggedId: string,
  x: number,
  y: number,
): number | null {
  const over = boxes.find(
    (b) => b.id !== draggedId && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom,
  );
  if (!over) return null;
  const index = tiles.findIndex((t) => t.id === over.id);
  return index < 0 ? null : index;
}

/**
 * The size that puts a tile's bottom-right corner under the pointer. `origin` is the tile's
 * top-left; `cell` is one column's width and one row's height, `gap` the space between cells.
 */
export function sizeAt(
  origin: { left: number; top: number },
  cell: { width: number; height: number },
  gap: number,
  x: number,
  y: number,
): { cols: number; rows: number } {
  // n cells span n * cell + (n - 1) * gap, so n = (extent + gap) / (cell + gap).
  const cols = (x - origin.left + gap) / (cell.width + gap);
  const rows = (y - origin.top + gap) / (cell.height + gap);
  return clampSize(cols, rows);
}
