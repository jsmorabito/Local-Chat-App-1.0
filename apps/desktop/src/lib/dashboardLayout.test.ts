import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIZE,
  GRID_COLS,
  MAX_ROWS,
  MIN_COLS,
  MIN_ROWS,
  PAGE_ROWS,
  clampSize,
  dropEmptyPages,
  fillLeft,
  grow,
  indexUnder,
  move,
  normalize,
  pack,
  paginate,
  reorder,
  resize,
  resizeOnPage,
  sizeAt,
  step,
  toPage,
  type Tile,
} from "./dashboardLayout";

const t = (id: string, cols = 6, rows = 4): Tile => ({ id, cols, rows });

describe("normalize", () => {
  it("keeps the saved order and sizes for widgets that still exist", () => {
    const saved = [t("b", 4, 3), t("a", 12, 6)];
    expect(normalize(saved, ["a", "b"])).toEqual(saved);
  });

  it("drops widgets that are gone and puts new ones on the end", () => {
    const out = normalize([t("gone"), t("a")], ["a", "new"]);
    expect(out.map((x) => x.id)).toEqual(["a", "new"]);
    expect(out[1]).toMatchObject(DEFAULT_SIZE);
  });

  it("gives a new widget the size it prefers", () => {
    const out = normalize([], ["calendar"], { calendar: { cols: 12, rows: 8 } });
    expect(out).toEqual([t("calendar", 12, 8)]);
  });

  it("keeps the first of a widget listed twice and fixes sizes out of range", () => {
    const out = normalize(
      [t("a", 99, 99), t("a", 3, 3), { id: "b", cols: "x", rows: -4 }],
      ["a", "b"],
    );
    expect(out).toEqual([t("a", GRID_COLS, MAX_ROWS), { id: "b", cols: MIN_COLS, rows: MIN_ROWS }]);
  });

  it("copes with a saved layout that isn't a list, or has junk in it", () => {
    for (const saved of [null, undefined, "x", 5, {}, [null, 3, "a", { id: 4 }]]) {
      expect(normalize(saved, ["a"])).toEqual([t("a")]);
    }
  });
});

describe("move", () => {
  const tiles = [t("a"), t("b"), t("c")];

  it("moves a tile to a place", () => {
    expect(move(tiles, "a", 2).map((x) => x.id)).toEqual(["b", "c", "a"]);
    expect(move(tiles, "c", 0).map((x) => x.id)).toEqual(["c", "a", "b"]);
  });

  it("keeps the order for the same place, an unknown id, or a place out of range", () => {
    expect(move(tiles, "b", 1)).toBe(tiles);
    expect(move(tiles, "zzz", 0)).toBe(tiles);
    expect(move(tiles, "a", 99).map((x) => x.id)).toEqual(["b", "c", "a"]);
    expect(move(tiles, "c", -5).map((x) => x.id)).toEqual(["c", "a", "b"]);
  });
});

describe("resize", () => {
  it("sets one tile's size within range and leaves the rest", () => {
    const out = resize([t("a"), t("b")], "b", 100, 1);
    expect(out[0]).toEqual(t("a"));
    expect(out[1]).toEqual({ id: "b", cols: GRID_COLS, rows: MIN_ROWS });
  });

  it("returns the same list when nothing changes", () => {
    const tiles = [t("a", 6, 4)];
    expect(resize(tiles, "a", 6, 4)).toBe(tiles);
    expect(resize(tiles, "nope", 3, 3)).toBe(tiles);
  });
});

describe("clampSize", () => {
  it("rounds and bounds", () => {
    expect(clampSize(5.6, 3.2)).toEqual({ cols: 6, rows: 3 });
    expect(clampSize(NaN, NaN)).toEqual({ cols: MIN_COLS, rows: MIN_ROWS });
  });
});

describe("indexUnder", () => {
  const tiles = [t("a"), t("b"), t("c")];
  const boxes = [
    { id: "a", left: 0, top: 0, right: 100, bottom: 100 },
    { id: "b", left: 110, top: 0, right: 210, bottom: 100 },
    { id: "c", left: 0, top: 110, right: 100, bottom: 210 },
  ];

  it("gives the place of the tile the pointer is over", () => {
    expect(indexUnder(tiles, boxes, "a", 150, 50)).toBe(1);
    expect(indexUnder(tiles, boxes, "a", 50, 150)).toBe(2);
  });

  it("gives nothing over a gap, outside, or only over itself", () => {
    expect(indexUnder(tiles, boxes, "a", 105, 50)).toBeNull();
    expect(indexUnder(tiles, boxes, "a", 500, 500)).toBeNull();
    expect(indexUnder(tiles, boxes, "a", 50, 50)).toBeNull();
  });
});

describe("sizeAt", () => {
  const cell = { width: 100, height: 80 };
  const origin = { left: 10, top: 20 };

  it("counts the cells and gaps between the corner and the pointer", () => {
    // Three columns across: 3 * 100 + 2 * 10 = 320 wide.
    expect(sizeAt(origin, cell, 10, 10 + 320, 20 + 80)).toEqual({ cols: 3, rows: 2 });
    // Two rows: 2 * 80 + 10 = 170 tall.
    expect(sizeAt(origin, cell, 10, 10 + 110, 20 + 170)).toEqual({ cols: 2, rows: 2 });
  });

  it("stays within the grid when dragged far", () => {
    expect(sizeAt(origin, cell, 10, 5000, 5000)).toEqual({ cols: GRID_COLS, rows: MAX_ROWS });
    expect(sizeAt(origin, cell, 10, -50, -50)).toEqual({ cols: MIN_COLS, rows: MIN_ROWS });
  });
});

const on = (page: number, id: string, cols = 6, rows = 4): Tile => ({ id, cols, rows, page });
const pagesOf = (tiles: Tile[]) => tiles.map((x) => `${x.id}${x.page}`);

describe("pack", () => {
  it("puts each widget in the first gap it fits", () => {
    expect(pack([t("a", 8, 4), t("b", 4, 8), t("c", 8, 4)])).toEqual([
      { id: "a", col: 0, row: 0, cols: 8, rows: 4 },
      { id: "b", col: 8, row: 0, cols: 4, rows: 8 },
      { id: "c", col: 0, row: 4, cols: 8, rows: 4 },
    ]);
  });

  it("gives nothing when they don't all fit", () => {
    expect(pack([t("a", 12, 5), t("b", 6, 4)])).toBeNull();
  });
});

describe("grow", () => {
  // Every mix of sizes that fits, from a fixed sequence so a failure can be repeated.
  it("never overlaps or leaves the page, and never shrinks a widget", () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 300; round++) {
      const tiles: Tile[] = [];
      for (let i = 0; i < 6; i++) {
        const more = [...tiles, t(`w${i}`, 2 + next(8), 2 + next(5))];
        if (pack(more)) tiles.push(more.at(-1)!);
      }
      const cells = new Set<string>();
      let area = 0;
      for (const [i, p] of grow(pack(tiles)!).entries()) {
        expect(p.cols >= tiles[i]!.cols && p.rows >= tiles[i]!.rows).toBe(true);
        expect(p.col >= 0 && p.row >= 0).toBe(true);
        expect(p.col + p.cols <= GRID_COLS && p.row + p.rows <= PAGE_ROWS).toBe(true);
        area += p.cols * p.rows;
        for (let c = 0; c < p.cols; c++)
          for (let r = 0; r < p.rows; r++) cells.add(`${p.col + c},${p.row + r}`);
      }
      expect(cells.size).toBe(area);
    }
  });

  it("fills the page", () => {
    for (const tiles of [
      [t("a", 2, 2)],
      [t("a", 4, 3), t("b", 4, 3)],
      [t("a", 8, 4), t("b", 4, 6), t("c", 5, 3)],
      [t("a", 6, 4), t("b", 6, 4), t("c", 6, 4)],
    ]) {
      const area = grow(pack(tiles)!).reduce((sum, p) => sum + p.cols * p.rows, 0);
      expect(area).toBe(GRID_COLS * PAGE_ROWS);
    }
  });
});

describe("paginate", () => {
  it("fills pages in turn for a layout from before there were pages", () => {
    const out = paginate([t("a", 12, 5), t("b", 12, 4), t("c", 12, 3)]);
    expect(pagesOf(out)).toEqual(["a0", "c0", "b1"]);
  });

  it("keeps saved pages, and sends what doesn't fit to the next page with room", () => {
    const out = paginate([on(0, "a", 12, 8), on(0, "b"), on(1, "c", 12, 8), on(3, "d")]);
    expect(pagesOf(out)).toEqual(["a0", "c1", "b2", "d3"]);
  });

  it("closes the gaps left by empty pages", () => {
    expect(pagesOf(dropEmptyPages([on(1, "a"), on(4, "b")]))).toEqual(["a0", "b1"]);
  });
});

describe("changing a page", () => {
  it("moves a widget to a page with room, at either end", () => {
    const tiles = [on(0, "a"), on(0, "b"), on(1, "c")];
    expect(pagesOf(toPage(tiles, "a", 1)!)).toEqual(["b0", "c1", "a1"]);
    expect(pagesOf(toPage(tiles, "a", 1, "first")!)).toEqual(["b0", "a1", "c1"]);
    expect(toPage([on(0, "a"), on(1, "b", 12, 8)], "a", 1)).toBeNull();
  });

  it("grows a widget only as far as its page has room", () => {
    const tiles = [on(0, "a", 6, 4), on(0, "b", 12, 3)];
    expect(resizeOnPage(tiles, "a", 12, 8)[0]).toEqual(on(0, "a", 12, 5));
    expect(resizeOnPage([on(0, "a", 12, 8)], "a", 3, 2)[0]).toEqual(on(0, "a", 3, 2));
  });

  it("leaves the order when the page wouldn't fit another way, or for another page", () => {
    const tiles = [on(0, "a"), on(1, "b")];
    expect(reorder(tiles, "a", 1)).toBe(tiles);
  });

  it("steps past a place where the page wouldn't fit, and says when there is none", () => {
    const tiles = [on(0, "a", 3, 6), on(0, "b", 5, 4), on(0, "c", 8, 4), on(0, "d", 3, 2)];
    expect(reorder(tiles, "a", 1)).toBe(tiles);
    expect(pagesOf(step(tiles, "a", 1)!)).toEqual(["b0", "c0", "a0", "d0"]);
    expect(step(tiles, "a", -1)).toBeNull();
    // Only the first of these places fits, so the next step has nowhere to go on this page.
    const wide = [on(0, "a", 7), on(0, "b", 5), on(0, "c", 5), on(0, "d", 7), on(1, "e")];
    const once = step(wide, "a", 1)!;
    expect(pagesOf(once)).toEqual(["b0", "a0", "c0", "d0", "e1"]);
    expect(step(once, "a", 1)).toBeNull();
  });

  it("fills the left half, and moves on what no longer fits", () => {
    const out = fillLeft([on(0, "a"), on(0, "b"), on(0, "c"), on(0, "d")], "d");
    expect(pagesOf(out)).toEqual(["d0", "a0", "b0", "c1"]);
    expect(out[0]).toMatchObject({ cols: 6, rows: PAGE_ROWS });
  });
});
