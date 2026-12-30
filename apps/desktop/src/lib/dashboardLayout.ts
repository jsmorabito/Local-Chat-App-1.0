// The Dashboard's layout: pages of widgets. A page is a grid of 12 columns and 8 rows that fills the
// window, so a page never scrolls. Each widget is a number of columns wide and rows tall, and a
// page's widgets are packed in order, each in the first place it fits. A widget that doesn't fit
// goes to another page. When you aren't arranging them, widgets grow into the space left over.

export const GRID_COLS = 12;
export const PAGE_ROWS = 8;
export const MAX_ROWS = PAGE_ROWS;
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
  /** The page it is on, 0 first. Layouts saved before there were pages don't have it. */
  page?: number;
}

/** Where a tile is on its page: its first column and row (0 is first) and its size in cells. */
export interface Place {
  id: string;
  col: number;
  row: number;
  cols: number;
  rows: number;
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
      const { id, cols, rows, hidden, page } = t as Record<string, unknown>;
      if (typeof id !== "string" || !known.has(id) || seen.has(id)) continue;
      seen.add(id);
      const size = clampSize(Number(cols), Number(rows));
      out.push({
        id,
        ...size,
        ...(hidden === true ? { hidden } : {}),
        ...(Number.isInteger(page) && (page as number) >= 0 ? { page: page as number } : {}),
      });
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

// ── Pages ──────────────────────────────────────────────────────────────────────────────────
const pageOf = (t: Tile) => t.page ?? 0;

/** The tiles on one page, in order. */
export const onPage = (tiles: Tile[], page: number) => tiles.filter((t) => pageOf(t) === page);

/** How many pages the tiles take, counting empty ones before the last. At least one. */
export const pageCount = (tiles: Tile[]) => Math.max(1, ...tiles.map((t) => pageOf(t) + 1));

const isFree = (taken: Place[], p: Omit<Place, "id">) =>
  p.col >= 0 &&
  p.row >= 0 &&
  p.col + p.cols <= GRID_COLS &&
  p.row + p.rows <= PAGE_ROWS &&
  !taken.some(
    (t) =>
      p.col < t.col + t.cols &&
      t.col < p.col + p.cols &&
      p.row < t.row + t.rows &&
      t.row < p.row + p.rows,
  );

/** Places a page's tiles, each in the first gap it fits. Null when they don't all fit. */
export function pack(tiles: Tile[]): Place[] | null {
  const placed: Place[] = [];
  for (const { id, cols, rows } of tiles) {
    let at: Place | null = null;
    for (let row = 0; !at && row + rows <= PAGE_ROWS; row++)
      for (let col = 0; !at && col + cols <= GRID_COLS; col++)
        if (isFree(placed, { col, row, cols, rows })) at = { id, col, row, cols, rows };
    if (!at) return null;
    placed.push(at);
  }
  return placed;
}

const fits = (tiles: Tile[]) => pack(tiles) !== null;

/** The same places with each widget stretched into the empty space beside it. */
export function grow(places: Place[]): Place[] {
  const out = places.map((p) => ({ ...p }));
  // Right and down first: packing starts at the top left, so that is where space is left over.
  const wider: ((p: Place) => Place)[] = [
    (p) => ({ ...p, cols: p.cols + 1 }),
    (p) => ({ ...p, rows: p.rows + 1 }),
    (p) => ({ ...p, col: p.col - 1, cols: p.cols + 1 }),
    (p) => ({ ...p, row: p.row - 1, rows: p.rows + 1 }),
  ];
  for (const step of wider) {
    for (let i = 0; i < out.length; i++) {
      const others = out.filter((_, j) => j !== i);
      for (let next = step(out[i]!); isFree(others, next); next = step(next)) out[i] = next;
    }
  }
  return out;
}

/**
 * The tiles with every one on a page it fits on, in page order. One that doesn't fit its page goes
 * to the next page with room. One with no page goes to the first page with room, or a new one.
 */
export function paginate(tiles: Tile[]): Tile[] {
  const pages: Tile[][] = [];
  const last = Math.max(-1, ...tiles.map((t) => t.page ?? -1));
  let waiting: Tile[] = [];
  for (let page = 0; page <= last || waiting.length > 0; page++) {
    const here: Tile[] = [];
    const next: Tile[] = [];
    for (const t of [...tiles.filter((t) => t.page === page), ...waiting])
      (fits([...here, t]) ? here : next).push(t);
    pages.push(here);
    waiting = next;
  }
  for (const t of tiles.filter((t) => t.page === undefined)) {
    const room = pages.find((p) => fits([...p, t]));
    if (room) room.push(t);
    else pages.push([t]);
  }
  return pages.flatMap((p, page) => p.map((t) => (t.page === page ? t : { ...t, page })));
}

/** The tiles with empty pages taken out. */
export function dropEmptyPages(tiles: Tile[]): Tile[] {
  const used = [...new Set(tiles.map(pageOf))].sort((a, b) => a - b);
  return tiles.map((t) => ({ ...t, page: used.indexOf(pageOf(t)) }));
}

/** The tiles with `id` moved to a place in the order, unless its page wouldn't fit that way. */
export function reorder(tiles: Tile[], id: string, to: number): Tile[] {
  const page = tiles[to]?.page;
  if (page === undefined || tiles.find((t) => t.id === id)?.page !== page) return tiles;
  const next = move(tiles, id, to);
  return fits(onPage(next, page)) ? next : tiles;
}

/**
 * The tiles with `id` moved to the nearest place that way on its page where they all still fit, or
 * null when there is none. `by` is 1 or -1.
 */
export function step(tiles: Tile[], id: string, by: number): Tile[] | null {
  const from = tiles.findIndex((t) => t.id === id);
  if (from < 0) return null;
  for (let to = from + by; tiles[to]?.page === tiles[from]!.page; to += by) {
    const next = reorder(tiles, id, to);
    if (next !== tiles) return next;
  }
  return null;
}

/** The tiles with `id` on another page, or null when that page has no room for it. */
export function toPage(
  tiles: Tile[],
  id: string,
  page: number,
  end: "first" | "last" = "last",
): Tile[] | null {
  const tile = tiles.find((t) => t.id === id);
  if (!tile) return null;
  if (tile.page === page) return tiles;
  const moved = { ...tile, page };
  const rest = tiles.filter((t) => t.id !== id);
  const there = onPage(rest, page);
  const joined = end === "first" ? [moved, ...there] : [...there, moved];
  if (!fits(joined)) return null;
  return paginate([...rest.filter((t) => pageOf(t) !== page), ...joined]);
}

/** The tiles with `id` as near to a new size as its page has room for. */
export function resizeOnPage(tiles: Tile[], id: string, cols: number, rows: number): Tile[] {
  const tile = tiles.find((t) => t.id === id);
  if (!tile) return tiles;
  const size = clampSize(cols, rows);
  const toward = (from: number, to: number) =>
    Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => to + Math.sign(from - to) * i);
  let best = tiles;
  let distance = Math.abs(tile.cols - size.cols) + Math.abs(tile.rows - size.rows);
  for (const c of toward(tile.cols, size.cols))
    for (const r of toward(tile.rows, size.rows)) {
      const left = Math.abs(c - size.cols) + Math.abs(r - size.rows);
      if (left >= distance) continue;
      const next = resize(tiles, id, c, r);
      if (!fits(onPage(next, pageOf(tile)))) continue;
      best = next;
      distance = left;
    }
  return best;
}

/**
 * The tiles with `id` filling the left half of its page. The others are packed beside it, and any
 * that no longer fit go to a page with room.
 */
export function fillLeft(tiles: Tile[], id: string): Tile[] {
  const tile = tiles.find((t) => t.id === id);
  if (!tile) return tiles;
  const first = tiles.findIndex((t) => pageOf(t) === pageOf(tile));
  return paginate(resize(move(tiles, id, first), id, GRID_COLS / 2, PAGE_ROWS));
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
