import { describe, expect, it } from "vitest";
import { EMPTY_SEARCH, highlight, isActive, searchTerms, toQuery } from "./searchView";

describe("search panel helpers", () => {
  it("is active only when searching or filtering", () => {
    expect(isActive(EMPTY_SEARCH)).toBe(false);
    expect(isActive({ ...EMPTY_SEARCH, text: "  " })).toBe(false);
    expect(isActive({ ...EMPTY_SEARCH, text: "x" })).toBe(true);
    expect(isActive({ ...EMPTY_SEARCH, from: "2026-10-01" })).toBe(true);
  });

  it("builds the query, with whole local days for the date range", () => {
    const q = toQuery({
      text: " saturn ",
      libraryId: "lib-1",
      projectId: "p",
      from: "2026-10-01",
      to: "2026-10-02",
    });
    expect(q).toEqual({
      text: "saturn",
      libraryIds: ["lib-1"],
      projectId: "p",
      fromMs: new Date(2026, 9, 1).getTime(),
      toMs: new Date(2026, 9, 3).getTime() - 1,
    });
    expect(toQuery({ ...EMPTY_SEARCH, from: "not a date" })).toEqual({ text: "" });
  });

  it("splits terms like Rust does", () => {
    expect(searchTerms('three "s-ic  stage"  rocket')).toEqual(["three", "s-ic stage", "rocket"]);
  });

  it("marks matches case-insensitively, longest first", () => {
    expect(highlight("…Three stages: S-IC…", "stage three")).toEqual([
      { text: "…", match: false },
      { text: "Three", match: true },
      { text: " ", match: false },
      { text: "stage", match: true },
      { text: "s: S-IC…", match: false },
    ]);
    expect(highlight("a <b>tag</b>", "tag")).toEqual([
      { text: "a <b>", match: false },
      { text: "tag", match: true },
      { text: "</b>", match: false },
    ]);
    expect(highlight("text", "")).toEqual([{ text: "text", match: false }]);
  });
});
