// The floating note's slash menu: when it opens, how it filters, and the Markdown it writes.
import { describe, expect, it } from "vitest";
import { NOTE_COMMANDS, filterNoteCommands, findSlash, slashEdit } from "./noteSlash";

function run(id: string, text: string) {
  const command = NOTE_COMMANDS.find((c) => c.id === id)!;
  const trigger = findSlash(text, 0, text.length)!;
  const edit = slashEdit(command, trigger, text, 0);
  // Apply the changes from the end so earlier positions stay right.
  let out = text;
  for (const c of [...edit.changes].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  }
  return { out, cursor: edit.cursor };
}

describe("note slash menu", () => {
  it("opens for a slash at the start of a line or after a space, not inside an address", () => {
    expect(findSlash("/", 0, 1)).toMatchObject({ from: 0, to: 1, query: "" });
    expect(findSlash("see /He", 10, 17)).toMatchObject({ from: 14, query: "he" });
    expect(findSlash("https://x", 0, 9)).toBeNull();
    expect(findSlash("and/or", 0, 6)).toBeNull();
    expect(findSlash("/two words", 0, 10)).toBeNull();
  });

  it("filters by name and by other words, name matches first", () => {
    expect(filterNoteCommands("").length).toBe(NOTE_COMMANDS.length);
    expect(filterNoteCommands("head").map((c) => c.id)).toEqual(["h1", "h2", "h3"]);
    expect(filterNoteCommands("checklist").map((c) => c.id)).toEqual(["todo"]);
    expect(filterNoteCommands("zzz")).toEqual([]);
    // Only the start of a word counts: a stray "/a" in a sentence matches nothing.
    expect(filterNoteCommands("a")).toEqual([]);
    expect(filterNoteCommands("list").map((c) => c.id)).toEqual(["bullets", "numbers", "todo"]);
  });

  it("starts the line with a heading or a to-do, replacing the slash", () => {
    expect(run("h2", "/")).toEqual({ out: "## ", cursor: 3 });
    expect(run("todo", "/")).toEqual({ out: "- [ ] ", cursor: 6 });
    // A marker already on the line is swapped, not stacked.
    expect(run("h1", "- /h")).toEqual({ out: "# ", cursor: 2 });
    expect(run("bullets", "## Title /b").out).toBe("- Title ");
  });

  it("puts the cursor between the marks of bold and a code block", () => {
    expect(run("bold", "word /b")).toEqual({ out: "word ****", cursor: 7 });
    expect(run("codeblock", "/c")).toEqual({ out: "```\n\n```", cursor: 4 });
    // After words, a block starts on its own line.
    expect(run("divider", "text /d").out).toBe("text \n\n---\n");
    // Under a line of words, a blank line goes first, or the words would become a heading.
    const divider = NOTE_COMMANDS.find((c) => c.id === "divider")!;
    const t = findSlash("/d", 10, 12)!;
    expect(slashEdit(divider, t, "/d", 10, false).changes[0]?.insert).toBe("\n---\n");
  });
});
