import { describe, expect, it } from "vitest";
import { project, randomSolid, solid, SOLID_NAMES } from "./platonic";

describe("Platonic solids", () => {
  it("have the right numbers of vertices and edges", () => {
    const counts = Object.fromEntries(
      SOLID_NAMES.map((n) => [n, [solid(n).vertices.length, solid(n).edges.length]]),
    );
    expect(counts).toEqual({
      tetrahedron: [4, 6],
      cube: [8, 12],
      octahedron: [6, 12],
      dodecahedron: [20, 30],
      icosahedron: [12, 30],
    });
  });

  it("sit on the unit sphere", () => {
    for (const n of SOLID_NAMES)
      for (const v of solid(n).vertices) expect(Math.hypot(...v)).toBeCloseTo(1);
  });

  it("pick each solid across the range of random numbers", () => {
    const picked = [0, 0.2, 0.4, 0.6, 0.8, 0.999].map((r) => randomSolid(() => r).name);
    expect(new Set(picked)).toEqual(new Set(SOLID_NAMES));
  });

  it("project one line per edge, inside a small box", () => {
    const lines = project(solid("icosahedron"), 1, 0.3);
    expect(lines).toHaveLength(30);
    for (const l of lines) {
      for (const c of [l.x1, l.y1, l.x2, l.y2]) expect(Math.abs(c)).toBeLessThan(1.3);
      expect(Math.abs(l.depth)).toBeLessThanOrEqual(1);
    }
  });
});
