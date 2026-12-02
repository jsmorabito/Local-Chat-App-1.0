import { describe, expect, it } from "vitest";
import { changeItem, parseChecklist, withItem, withoutDone } from "./checklist";

describe("checklist text", () => {
  const text = "# Today\n- [ ] one\n- [x] two\n* [ ] three\nplain\n";

  it("reads ticked and open items and ignores the rest", () => {
    expect(parseChecklist(text)).toEqual([
      { line: 1, text: "one", done: false },
      { line: 2, text: "two", done: true },
      { line: 3, text: "three", done: false },
    ]);
  });

  it("adds an item on its own line, even to a file with no final newline", () => {
    expect(withItem("", "a")).toBe("- [ ] a\n");
    expect(withItem("- [ ] x", "a")).toBe("- [ ] x\n- [ ] a\n");
  });

  it("ticks, unticks and removes one item, keeping the rest of the file", () => {
    const [one, two] = parseChecklist(text);
    expect(changeItem(text, one!, "toggle")).toContain("- [x] one");
    expect(changeItem(text, two!, "toggle")).toContain("- [ ] two");
    expect(changeItem(text, one!, "remove")).toBe("# Today\n- [x] two\n* [ ] three\nplain\n");
  });

  it("leaves the file alone when the line has changed since it was read", () => {
    const [one] = parseChecklist(text);
    const edited = text.replace("one", "uno");
    expect(changeItem(edited, one!, "remove")).toBe(edited);
  });

  it("clears only the ticked items", () => {
    expect(withoutDone(text)).toBe("# Today\n- [ ] one\n* [ ] three\nplain\n");
  });
});
