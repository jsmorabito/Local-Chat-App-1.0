// @vitest-environment jsdom
// The note editor draws Markdown styled while the text stays plain.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { continueList, createNoteEditor, removeHeading, type NoteEditor } from "./noteEditor";
import { applyMove, handlesPlugin } from "./noteDrag";
import { moveItem } from "./listDrag";

describe("note editor", () => {
  let parent: HTMLElement;
  let editor: NoteEditor;
  const changes: string[] = [];

  beforeEach(() => {
    // jsdom has no layout, which the editor asks about when it measures text.
    const none = { length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] };
    const box = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    Range.prototype.getClientRects = () => none as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => ({ ...box, toJSON: () => box }) as DOMRect;
    parent = document.createElement("div");
    document.body.append(parent);
    changes.length = 0;
    editor = createNoteEditor(parent, {
      text: "# Title\n\n- first\n- see https://example.com/a.\n\nplain **bold**",
      label: "Note",
      editable: true,
      onChange: (t) => changes.push(t),
    });
    // Put the cursor on the last line, away from the heading.
    editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
  });
  afterEach(() => {
    editor.destroy();
    parent.remove();
  });

  it("starts the next bullet right below, even in a list with blank lines between items", () => {
    const text = "- a\n\n- b";
    editor.view.dispatch({
      changes: { from: 0, to: editor.view.state.doc.length, insert: text },
      selection: { anchor: text.length },
    });
    expect(continueList(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("- a\n\n- b\n- ");
    // On the empty item, Enter ends the list.
    continueList(editor.view);
    expect(editor.view.state.doc.toString()).toBe("- a\n\n- b\n");
  });

  it("styles headings, bullets, addresses and bold without changing the text", () => {
    // The fold arrow in the margin is part of the line's text content.
    expect(parent.querySelector(".note-h1")?.textContent?.replace(/^[▾▸]/, "")).toBe("Title");
    expect(parent.querySelectorAll(".note-bullet")).toHaveLength(2);
    // A bare address is underlined, without the full stop that ends the sentence.
    expect(parent.querySelector(".note-link")?.textContent).toBe("https://example.com/a");
    expect(parent.querySelector(".note-strong")?.textContent).toContain("bold");
    expect(editor.view.state.doc.toString()).toContain("# Title\n\n- first");
  });

  it("crosses out text between double tildes and fades the tildes away from the cursor", () => {
    const text = "plain\n\n~~done~~ and more";
    editor.view.dispatch({
      changes: { from: 0, to: editor.view.state.doc.length, insert: text },
      selection: { anchor: 0 },
    });
    expect(parent.querySelector(".note-strike")?.textContent).toContain("done");
    expect(editor.view.state.doc.toString()).toBe(text);
  });

  it("changes a suggested piece of text only when it appears exactly once", () => {
    const set = (text: string) =>
      editor.view.dispatch({
        changes: { from: 0, to: editor.view.state.doc.length, insert: text },
      });
    set("call the bank\nbuy milk");
    expect(editor.replaceExact("call the bank", "~~call the bank~~")).toBe("done");
    expect(editor.view.state.doc.toString()).toBe("~~call the bank~~\nbuy milk");
    // The same change again must not wrap it a second time.
    expect(editor.replaceExact("call the bank", "~~call the bank~~")).toBe("already");
    expect(editor.view.state.doc.toString()).toBe("~~call the bank~~\nbuy milk");
    expect(editor.replaceExact("not there", "x")).toBe("missing");
    set("milk\nmilk");
    expect(editor.replaceExact("milk", "")).toBe("ambiguous");
    expect(editor.view.state.doc.toString()).toBe("milk\nmilk");
  });

  it("shows the Markdown marks only on the line your cursor is on, but never a heading's #", () => {
    const h1 = () => parent.querySelector(".note-h1")?.textContent?.replace(/^[▾▸]/, "");
    expect(h1()).toBe("Title");
    editor.view.dispatch({ selection: { anchor: 3 } });
    expect(h1()).toBe("Title");
    // Other marks (here the bold's **) show on the line the cursor is on.
    editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
    expect(parent.querySelector(".note-mark")?.textContent).toBe("**");
  });

  it("reports typing but not a reload", () => {
    editor.view.dispatch({ changes: { from: 0, insert: "x" }, userEvent: "input.type" });
    expect(changes).toHaveLength(1);
    editor.setText("replaced");
    expect(changes).toHaveLength(1);
    expect(editor.view.state.doc.toString()).toBe("replaced");
  });

  it("has a grip for moving bullets, and a dropped bullet is one edit that is saved", () => {
    expect(parent.querySelector(".note-drag-handle")).not.toBeNull();
    const lines = editor.view.state.doc.toString().split("\n");
    // "- first" (line 2) dropped after "- see ..." (line 3).
    const move = moveItem(lines, 2, 3, true);
    expect(move).not.toBeNull();
    if (move) applyMove(editor.view, move);
    expect(editor.view.state.doc.toString()).toBe(
      "# Title\n\n- see https://example.com/a.\n- first\n\nplain **bold**",
    );
    expect(changes.at(-1)).toBe(editor.view.state.doc.toString());
    // The cursor is at the end of the moved bullet.
    expect(editor.view.state.selection.main.head).toBe(editor.view.state.doc.line(4).to);
    editor.destroy();
    expect(parent.querySelector(".note-drag-handle")).toBeNull();
    // afterEach destroys again; make a fresh one for it.
    editor = createNoteEditor(parent, {
      text: "",
      label: "Note",
      editable: true,
      onChange: () => {},
    });
  });

  it("doesn't offer a grip on a bullet-looking line inside a code block", () => {
    editor.destroy();
    editor = createNoteEditor(parent, {
      text: "- real\n\n```\n- code\n```",
      label: "Note",
      editable: true,
      onChange: () => {},
    });
    const handle = parent.querySelector<HTMLElement>(".note-drag-handle");
    const grips = editor.view.plugin(handlesPlugin);
    grips?.place(0);
    expect(handle?.hidden).toBe(false);
    grips?.place(3);
    expect(handle?.hidden).toBe(true);
  });

  it("hides the grip when the pointer leaves the text, even with the cursor on a bullet", () => {
    const handle = parent.querySelector<HTMLElement>(".note-drag-handle");
    const grips = editor.view.plugin(handlesPlugin);
    editor.view.focus();
    editor.view.dispatch({ selection: { anchor: editor.view.state.doc.line(3).from } });
    grips?.pointer(0);
    grips?.place(2);
    expect(handle?.hidden).toBe(false);
    grips?.pointer(null);
    expect(handle?.hidden).toBe(true);
    // Typing or moving the cursor doesn't bring it back.
    editor.view.dispatch({ selection: { anchor: editor.view.state.doc.line(3).to } });
    return Promise.resolve().then(() => expect(handle?.hidden).toBe(true));
  });

  it("draws a link to an issue as a chip, and shows the words when the cursor is on its line", () => {
    editor.destroy();
    editor = createNoteEditor(parent, {
      text: "[INT-5 Add a slash menu](https://tasks.example/issue/INT-5)\n\nplain",
      label: "Note",
      editable: true,
      onChange: () => {},
    });
    editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
    const chip = parent.querySelector<HTMLAnchorElement>(".note-issue");
    expect(chip?.querySelector(".note-issue-id")?.textContent).toBe("INT-5");
    expect(chip?.textContent).toContain("Add a slash menu");
    editor.view.dispatch({ selection: { anchor: 3 } });
    expect(parent.querySelector(".note-issue")).toBeNull();
  });

  it("leaves a link that wraps onto two lines as text, since a widget can't hide a line break", () => {
    editor.destroy();
    editor = createNoteEditor(parent, {
      text: "[INT-5 a long\ntitle](https://tasks.example/issue/INT-5)\n\nplain",
      label: "Note",
      editable: true,
      onChange: () => {},
    });
    editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
    expect(parent.querySelector(".note-issue")).toBeNull();
  });

  it("leaves other links alone", () => {
    editor.destroy();
    editor = createNoteEditor(parent, {
      text: "[docs](https://example.com/docs)\n\nplain",
      label: "Note",
      editable: true,
      onChange: () => {},
    });
    editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
    expect(parent.querySelector(".note-issue")).toBeNull();
  });

  it("replaces highlighted words, keeping the blank space around them", () => {
    editor.destroy();
    editor = createNoteEditor(parent, {
      text: "one\ntwo words\nthree",
      label: "Note",
      editable: true,
      onChange: (t) => changes.push(t),
    });
    // The whole second line highlighted, with its line break.
    editor.replaceText(4, 14, "two words\n", "[X]");
    expect(editor.view.state.doc.toString()).toBe("one\n[X]\nthree");
    // If the words changed meanwhile, the text goes at the cursor instead of over something else.
    editor.view.dispatch({ selection: { anchor: 0 } });
    editor.replaceText(4, 7, "gone", "Y");
    expect(editor.view.state.doc.toString()).toBe("Yone\n[X]\nthree");
  });

  it("draws a to-do as a box and ticks it on a click", () => {
    const text = "- [ ] buy milk\n- [x] done\n\nplain";
    editor.view.dispatch({
      changes: { from: 0, to: editor.view.state.doc.length, insert: text },
      selection: { anchor: text.length },
    });
    const boxes = parent.querySelectorAll<HTMLElement>(".note-check");
    expect(boxes).toHaveLength(2);
    expect(boxes[1]?.classList.contains("note-check-on")).toBe(true);
    expect(parent.querySelectorAll(".note-done")).toHaveLength(1);
    boxes[0]?.click();
    expect(editor.view.state.doc.toString()).toBe("- [x] buy milk\n- [x] done\n\nplain");
  });

  it("keeps a heading's # hidden with the cursor on it, and Backspace removes the heading", () => {
    const text = "## Title\n\nbody";
    editor.view.dispatch({
      changes: { from: 0, to: editor.view.state.doc.length, insert: text },
      selection: { anchor: 5 },
    });
    expect(parent.querySelector(".note-h2")?.textContent).not.toContain("#");
    // The cursor is at the start of the words, just after the hidden "## ".
    editor.view.dispatch({ selection: { anchor: 3 } });
    expect(removeHeading(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("Title\n\nbody");
  });

  it("folds what is under a heading up to the next heading of the same level", () => {
    const text = "## One\n\nunder one\n\n### Sub\n\nunder sub\n\n## Two\n\nunder two";
    editor.view.dispatch({
      changes: { from: 0, to: editor.view.state.doc.length, insert: text },
      selection: { anchor: text.length },
    });
    const arrows = parent.querySelectorAll<HTMLElement>(".note-fold");
    expect(arrows).toHaveLength(3);
    arrows[0]?.click();
    // The first section, sub-heading included, is hidden; the second stays.
    expect(parent.textContent).not.toContain("under sub");
    expect(parent.textContent).toContain("under two");
    expect(parent.querySelectorAll(".note-fold")[0]?.getAttribute("aria-label")).toBe(
      "Expand section",
    );
    parent.querySelectorAll<HTMLElement>(".note-fold")[0]?.click();
    expect(parent.textContent).toContain("under sub");
    // The text itself was never changed.
    expect(editor.view.state.doc.toString()).toBe(text);
  });

  it("draws a divider as a line, and shows the dashes when the cursor is on it", () => {
    const text = "above\n\n---\n\nbelow";
    editor.view.dispatch({
      changes: { from: 0, to: editor.view.state.doc.length, insert: text },
      selection: { anchor: text.length },
    });
    expect(parent.querySelectorAll(".note-rule")).toHaveLength(1);
    editor.view.dispatch({ selection: { anchor: 8 } });
    expect(parent.querySelectorAll(".note-rule")).toHaveLength(0);
    expect(editor.view.state.doc.toString()).toBe(text);
  });

  it("moves the cursor out of a section it folds, and keeps it after a heading's hidden #", () => {
    const text = "## One\n\nunder one\n\n## Two";
    editor.view.dispatch({
      changes: { from: 0, to: editor.view.state.doc.length, insert: text },
      selection: { anchor: 12 },
    });
    parent.querySelectorAll<HTMLElement>(".note-fold")[0]?.click();
    // The cursor was in "under one", now hidden: it moves to the end of the heading.
    expect(editor.view.state.selection.main.head).toBe(6);
    // A cursor placed before the "## " goes to just after it.
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(editor.view.state.selection.main.head).toBe(3);
  });

  it("draws an empty to-do at the end of a line as a box", () => {
    const text = "- [ ]\n- [x]\nplain";
    editor.view.dispatch({
      changes: { from: 0, to: editor.view.state.doc.length, insert: text },
      selection: { anchor: text.length },
    });
    expect(parent.querySelectorAll(".note-check")).toHaveLength(2);
  });
});
