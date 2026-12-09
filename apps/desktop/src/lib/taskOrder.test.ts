import { describe, expect, it } from "vitest";
import { placed, withSection } from "./taskOrder";

describe("task order", () => {
  it("puts placed rows first, as placed, and the rest after in their own order", () => {
    const rows = ["a", "b", "c", "d"];
    expect(placed(rows, (r) => r, ["c", "a"])).toEqual(["c", "a", "b", "d"]);
  });

  it("leaves the rows alone when none is placed", () => {
    expect(placed(["a", "b"], (r) => r, [])).toEqual(["a", "b"]);
  });

  it("moves a section's keys to the end in their new order", () => {
    expect(withSection(["x", "a", "b", "y"], ["b", "a"])).toEqual(["x", "y", "b", "a"]);
  });

  it("keeps only the newest placements", () => {
    const many = Array.from({ length: 600 }, (_, i) => `k${i}`);
    const kept = withSection([], many);
    expect(kept).toHaveLength(500);
    expect(kept.at(-1)).toBe("k599");
  });
});
