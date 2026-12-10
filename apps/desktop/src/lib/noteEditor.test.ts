// @vitest-environment jsdom
// The note editor draws Markdown styled while the text stays plain.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { continueList, createNoteEditor, type NoteEditor } from "./noteEditor";
import { applyMove } from "./noteDrag";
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
    expect(parent.querySelector(".note-h1")?.textContent).toBe("Title");
    expect(parent.querySelectorAll(".note-bullet")).toHaveLength(2);
    // A bare address is underlined, without the full stop that ends the sentence.
    expect(parent.querySelector(".note-link")?.textContent).toBe("https://example.com/a");
    expect(parent.querySelector(".note-strong")?.textContent).toContain("bold");
    expect(editor.view.state.doc.toString()).toContain("# Title\n\n- first");
  });

  it("shows the Markdown marks only on the line your cursor is on", () => {
    // The heading's "# " is hidden while the cursor is elsewhere.
    expect(parent.querySelector(".note-h1")?.textContent).toBe("Title");
    editor.view.dispatch({ selection: { anchor: 3 } });
    expect(parent.querySelector(".note-h1")?.textContent).toBe("# Title");
    expect(parent.querySelector(".note-mark")?.textContent).toBe("#");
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
    editor.view.focus();
    editor.view.dispatch({ selection: { anchor: 0 } });
    return Promise.resolve().then(() => {
      expect(handle?.hidden).toBe(false);
      editor.view.dispatch({ selection: { anchor: editor.view.state.doc.line(4).from } });
      return Promise.resolve().then(() => expect(handle?.hidden).toBe(true));
    });
  });
});
