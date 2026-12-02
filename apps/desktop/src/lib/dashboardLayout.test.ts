import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIZE,
  GRID_COLS,
  MAX_ROWS,
  MIN_COLS,
  MIN_ROWS,
  clampSize,
  indexUnder,
  move,
  normalize,
  resize,
  sizeAt,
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
