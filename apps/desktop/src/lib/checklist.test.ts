import { describe, expect, it } from "vitest";
import {
  changeItem,
  itemsFromText,
  parseChecklist,
  withItem,
  withItems,
  withItemDue,
  withItemEdit,
  withoutDone,
} from "./checklist";

describe("checklist text", () => {
  const text = "# Today\n- [ ] one\n- [x] two\n* [ ] three\nplain\n";

  it("reads ticked and open items and ignores the rest", () => {
    expect(parseChecklist(text)).toEqual([
      { line: 1, text: "one", raw: "one", due: null, notes: "", links: [], done: false },
      { line: 2, text: "two", raw: "two", due: null, notes: "", links: [], done: true },
      { line: 3, text: "three", raw: "three", due: null, notes: "", links: [], done: false },
    ]);
  });

  it("reads a due day written as 📅 and sets or clears it on one line", () => {
    const [item] = parseChecklist("- [ ] Buy milk 📅 2026-12-08\n");
    expect(item).toMatchObject({ text: "Buy milk", due: new Date(2026, 11, 8) });
    const base = "- [ ] Buy milk 📅 2026-12-08\n- [ ] other\n";
    expect(withItemDue(base, item!, new Date(2026, 11, 9))).toBe(
      "- [ ] Buy milk 📅 2026-12-09\n- [ ] other\n",
    );
    expect(withItemDue(base, item!, null)).toBe("- [ ] Buy milk\n- [ ] other\n");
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

  it("keeps details as indented lines under an item, and edits, removes and clears them with it", () => {
    const text =
      "- [ ] Buy milk\n  from the shop\n  on the corner\n- [x] Done one\n  old note\n- [ ] other\n";
    const [milk, done, other] = parseChecklist(text);
    expect(milk!.notes).toBe("from the shop\non the corner");
    expect(done!.notes).toBe("old note");
    expect(other!.notes).toBe("");
    expect(withItemEdit(text, milk!, { notes: "just oat\nand soy" })).toBe(
      "- [ ] Buy milk\n  just oat\n  and soy\n- [x] Done one\n  old note\n- [ ] other\n",
    );
    expect(withItemEdit(text, other!, { text: "other thing", notes: "why" })).toContain(
      "- [ ] other thing\n  why",
    );
    expect(changeItem(text, milk!, "remove")).toBe("- [x] Done one\n  old note\n- [ ] other\n");
    expect(withoutDone(text)).toBe(
      "- [ ] Buy milk\n  from the shop\n  on the corner\n- [ ] other\n",
    );
    // A due day change leaves the details alone.
    expect(withItemDue(text, milk!, new Date(2026, 11, 9))).toContain(
      "- [ ] Buy milk 📅 2026-12-09\n  from the shop\n  on the corner\n",
    );
  });
  it("keeps a sub-list under an item as its own lines, and details that look like a list as details", () => {
    const text = "- [ ] a\n  - sub item\n- [ ] b\n";
    expect(parseChecklist(text).map((i) => i.notes)).toEqual(["", ""]);
    const [a] = parseChecklist("- [ ] a\n- [ ] b\n");
    const saved = withItemEdit("- [ ] a\n- [ ] b\n", a!, { notes: "- not a list\nplain" });
    expect(saved).toBe("- [ ] a\n  \\- not a list\n  plain\n- [ ] b\n");
    const [again] = parseChecklist(saved);
    expect(again!.notes).toBe("- not a list\nplain");
  });
  it("keeps links as 🔗 lines apart from details, and edits them with the item", () => {
    const text = "- [ ] a\n  🔗 https://linear.app/t/issue/PRO-1/x\n  some note\n- [ ] b\n";
    const [a] = parseChecklist(text);
    expect(a!.links).toEqual(["https://linear.app/t/issue/PRO-1/x"]);
    expect(a!.notes).toBe("some note");
    // Editing only the details keeps the links.
    expect(withItemEdit(text, a!, { notes: "new" })).toBe(
      "- [ ] a\n  🔗 https://linear.app/t/issue/PRO-1/x\n  new\n- [ ] b\n",
    );
    expect(withItemEdit(text, a!, { links: ["https://x.io/"] })).toBe(
      "- [ ] a\n  🔗 https://x.io/\n  some note\n- [ ] b\n",
    );
    expect(withItemEdit(text, a!, { links: [] })).toBe("- [ ] a\n  some note\n- [ ] b\n");
    // A due day change leaves them alone.
    expect(withItemDue(text, a!, new Date(2026, 11, 9))).toContain("📅 2026-12-09\n  🔗 https");
  });
});

describe("itemsFromText", () => {
  it("makes one item per line, without bullets, ticks, numbers or heading marks", () => {
    expect(itemsFromText("- buy milk\n* [ ] call  Sam\n\n2. pay rent\n## Plan\n> quoted")).toEqual([
      "buy milk",
      "call Sam",
      "pay rent",
      "Plan",
      "quoted",
    ]);
  });

  it("gives nothing for blank text", () => {
    expect(itemsFromText(" \n\n")).toEqual([]);
  });
});

describe("withItems", () => {
  it("adds each as an open item", () => {
    expect(withItems("- [ ] a\n", ["b", "c"])).toBe("- [ ] a\n- [ ] b\n- [ ] c\n");
  });
});
