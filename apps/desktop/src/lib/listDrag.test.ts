import { describe, expect, it } from "vitest";
import { blockEnd, isItem, moveItem, type Move } from "./listDrag";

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

  it("nests with the note's own indent, so tab-indented notes (Obsidian's) stay nested", () => {
    const lines = ["- a", "\t- a1", "\t\t- a2", "- b", "- c"];
    // c dropped beside a1 takes a1's tab, and b with nothing under it stays flat.
    expect(text(lines, moveItem(lines, 4, 1, true))).toBe(
      ["- a", "\t- a1", "\t\t- a2", "\t- c", "- b"].join("\n"),
    );
    // A block keeps its own extra tabs when it moves to another level.
    expect(text(lines, moveItem(lines, 1, 3, true))).toBe(
      ["- a", "- b", "- a1", "\t- a2", "- c"].join("\n"),
    );
    // And nested by tabs under a space-indented neighbour keeps that neighbour's spaces.
    const mixed = ["- a", "  - a1", "- b", "\t- b1"];
    expect(text(mixed, moveItem(mixed, 3, 1, true))).toBe(
      ["- a", "  - a1", "  - b1", "- b"].join("\n"),
    );
  });

  it("doesn't take rules for bullets", () => {
    expect(isItem("- item")).toBe(true);
    expect(isItem("- - -")).toBe(false);
    expect(isItem("***")).toBe(false);
    expect(isItem("  * * *  ")).toBe(false);
    expect(isItem("-- not a bullet")).toBe(false);
  });
});
