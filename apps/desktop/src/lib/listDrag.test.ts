import { describe, expect, it } from "vitest";
import { blockEnd, moveItem, type Move } from "./listDrag";

const text = (lines: string[], move: Move | null) => {
  if (!move) return null;
  const out = [...lines];
  out.splice(move.start, move.end - move.start + 1, ...move.lines);
  return out.join("\n");
};

const LINES = ["# Week", "- a", "  - a1", "  - a2", "- b", "- c", "", "plain"];

describe("moving a bullet", () => {
  it("takes the bullets nested under it", () => {
    expect(blockEnd(LINES, 1)).toBe(3);
    expect(blockEnd(LINES, 4)).toBe(4);
    expect(blockEnd(LINES, 5)).toBe(5);
  });

  it("moves a bullet and its children down past another bullet", () => {
    expect(text(LINES, moveItem(LINES, 1, 4, true))).toBe(
      ["# Week", "- b", "- a", "  - a1", "  - a2", "- c", "", "plain"].join("\n"),
    );
  });

  it("moves a bullet up above another", () => {
    expect(text(LINES, moveItem(LINES, 5, 1, false))).toBe(
      ["# Week", "- c", "- a", "  - a1", "  - a2", "- b", "", "plain"].join("\n"),
    );
  });

  it("nests a bullet dropped beside a nested one, and lifts it beside a top-level one", () => {
    expect(text(LINES, moveItem(LINES, 4, 2, true))).toBe(
      ["# Week", "- a", "  - a1", "  - b", "  - a2", "- c", "", "plain"].join("\n"),
    );
    expect(text(LINES, moveItem(LINES, 2, 5, true))).toBe(
      ["# Week", "- a", "  - a2", "- b", "- c", "- a1", "", "plain"].join("\n"),
    );
  });

  it("keeps a nested block's own nesting when it is re-indented", () => {
    const lines = ["- a", "- b", "  - b1", "    - b2", "- c"];
    expect(text(lines, moveItem(lines, 1, 0, false))).toBe(
      ["- b", "  - b1", "    - b2", "- a", "- c"].join("\n"),
    );
    expect(text(lines, moveItem(lines, 2, 0, false))).toBe(
      ["- b1", "  - b2", "- a", "- b", "- c"].join("\n"),
    );
  });

  it("can land under a heading or after plain text, at the left edge", () => {
    expect(text(LINES, moveItem(LINES, 2, 0, true))).toBe(
      ["# Week", "- a1", "- a", "  - a2", "- b", "- c", "", "plain"].join("\n"),
    );
    expect(text(LINES, moveItem(LINES, 4, 7, true))).toBe(
      ["# Week", "- a", "  - a1", "  - a2", "- c", "", "plain", "- b"].join("\n"),
    );
  });

  it("does nothing for a drop where it already is, inside itself, or from a non-bullet", () => {
    expect(moveItem(LINES, 1, 1, false)).toBeNull();
    expect(moveItem(LINES, 1, 2, true)).toBeNull();
    expect(moveItem(LINES, 1, 3, true)).toBeNull();
    expect(moveItem(LINES, 4, 3, true)).toBeNull();
    expect(moveItem(LINES, 4, 5, false)).toBeNull();
    expect(moveItem(LINES, 0, 5, true)).toBeNull();
    expect(moveItem(LINES, 4, 99, true)).toBeNull();
  });

  it("reports where the drop line goes and which line moved", () => {
    const move = moveItem(LINES, 1, 4, true);
    expect(move?.gap).toBe(5);
    expect(move && move.lines[move.moved]).toBe("- a");
  });
});
