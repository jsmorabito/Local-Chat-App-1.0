// Drag handles for the bullets in the floating note: a grip appears in the margin beside the
// bullet under the pointer; dragging it moves the bullet and what is nested under it.
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { isItem, moveItem, type Move } from "./listDrag";

/** Applies a move to the note as one edit, with the cursor at the end of the moved bullet. */
export function applyMove(view: EditorView, move: Move): void {
  const { doc } = view.state;
  const from = doc.line(move.start + 1).from;
  const to = doc.line(move.end + 1).to;
  const before = move.lines.slice(0, move.moved).reduce((sum, l) => sum + l.length + 1, 0);
  view.dispatch({
    changes: { from, to, insert: move.lines.join("\n") },
    selection: { anchor: from + before + (move.lines[move.moved] ?? "").length },
    scrollIntoView: true,
    userEvent: "move.drop",
  });
}

/** How far below the middle of its line the bullet's dot is drawn, by font. */
const dotOffsets = new Map<string, number>();
/** Whether a position is inside a code block, where a "- " line is code, not a bullet. */
export function inCode(state: EditorState, pos: number): boolean {
  let node = syntaxTree(state).resolveInner(pos, 1);
  for (;;) {
    if (node.name === "FencedCode" || node.name === "CodeBlock") return true;
    const parent = node.parent;
    if (!parent) return false;
    node = parent;
  }
}

const GRIP =
  '<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><circle cx="5.5" cy="3.5" r="1.1"/><circle cx="10.5" cy="3.5" r="1.1"/><circle cx="5.5" cy="8" r="1.1"/><circle cx="10.5" cy="8" r="1.1"/><circle cx="5.5" cy="12.5" r="1.1"/><circle cx="10.5" cy="12.5" r="1.1"/></svg>';
/** How close to the top or bottom edge the pointer scrolls the note, and by how much. */
const SCROLL_EDGE = 24;
const SCROLL_STEP = 10;

export const handlesPlugin = ViewPlugin.fromClass(
  class {
    handle = document.createElement("div");
    drop = document.createElement("div");
    /** The bullet line (0-based) the grip is beside. */
    line = -1;
    /** The pointer is over the note. An inactive window gets no pointer events, so the grip
     *  also follows the cursor's line. */
    hovering = false;
    /** The last height the pointer was reported at, to put the grip back after a scroll. */
    lastY: number | null = null;
    gone = false;
    move: Move | null = null;
    dragging = false;

    constructor(readonly view: EditorView) {
      this.handle.className = "note-drag-handle";
      this.handle.innerHTML = GRIP;
      this.handle.hidden = true;
      this.handle.setAttribute("aria-hidden", "true");
      this.drop.className = "note-drop-line";
      this.drop.hidden = true;
      view.dom.append(this.handle, this.drop);
      view.dom.addEventListener("mousemove", this.hover);
      view.dom.addEventListener("mouseleave", this.leave);
      view.scrollDOM.addEventListener("scroll", this.reposition);
      this.handle.addEventListener("pointerdown", this.start);
      this.handle.addEventListener("pointermove", this.track);
      this.handle.addEventListener("pointerup", this.finish);
      this.handle.addEventListener("pointercancel", this.cancel);
    }

    update(update: ViewUpdate) {
      if (this.dragging) return;
      if (
        update.docChanged ||
        update.selectionSet ||
        update.focusChanged ||
        update.geometryChanged
      ) {
        // The editor is mid-update: place the grip once it has settled.
        queueMicrotask(this.reposition);
      }
    }

    /** Puts the grip back beside the line under the pointer, or the cursor's line: the text
     *  moved (typing, scrolling), so where it was drawn is out of date. */
    reposition = () => {
      if (this.gone || this.dragging) return;
      this.line = -1;
      if (this.hovering && this.lastY !== null) this.pointer(this.lastY);
      else this.followCursor();
    };

    followCursor() {
      const { state } = this.view;
      if (!this.view.hasFocus || !state.facet(EditorView.editable)) return this.hide();
      this.place(state.doc.lineAt(state.selection.main.head).number - 1);
    }

    /** The bullet's dot is drawn a little off the middle of its line (how far depends on the
     *  font), so the grip is moved by the same amount to sit level with it. */
    dotOffset(): number {
      const bullet = this.view.contentDOM.querySelector(".note-bullet");
      if (!bullet) return 0;
      // Measured at the text's size: the dot is drawn larger, but centred where a text-sized
      // dot would be, so the grip lines up with that.
      const style = getComputedStyle(bullet.parentElement ?? bullet);
      const font = `${style.fontSize} ${style.fontFamily}`;
      const known = dotOffsets.get(font);
      if (known !== undefined) return known;
      const context = document.createElement("canvas").getContext("2d");
      if (!context) return 0;
      context.font = font;
      const m = context.measureText("•");
      const box = m.fontBoundingBoxAscent - m.fontBoundingBoxDescent;
      const ink = m.actualBoundingBoxAscent - m.actualBoundingBoxDescent;
      const offset = Number.isFinite(box - ink) ? (box - ink) / 2 : 0;
      dotOffsets.set(font, offset);
      return offset;
    }

    /** Puts the grip beside a line, or hides it when that line isn't a bullet. */
    place(line: number) {
      const { view } = this;
      const doc = view.state.doc;
      if (line < 0 || line >= doc.lines) return this.hide();
      const text = doc.line(line + 1);
      if (!isItem(text.text) || inCode(view.state, text.from)) return this.hide();
      if (line === this.line && !this.handle.hidden) return;
      const block = view.lineBlockAt(doc.line(line + 1).from);
      this.line = line;
      const top = view.documentTop + block.top - view.dom.getBoundingClientRect().top;
      this.handle.style.top = `${top + this.dotOffset()}px`;
      // A nested bullet's dot is moved right by its depth (a tab counts two), and the grip
      // moves with it. The grip's em is the editor's text size, like the gutter's.
      let depth = 0;
      for (const c of text.text.match(/^[ \t]*/)?.[0] ?? "") depth += c === "\t" ? 2 : 1;
      this.handle.style.left = `calc(var(--space-1) + ${depth} * var(--size-bullet-indent))`;
      this.handle.style.height = `${view.defaultLineHeight}px`;
      this.handle.hidden = false;
    }

    destroy() {
      this.gone = true;
      this.view.dom.removeEventListener("mousemove", this.hover);
      this.view.dom.removeEventListener("mouseleave", this.leave);
      this.view.scrollDOM.removeEventListener("scroll", this.reposition);
      this.handle.remove();
      this.drop.remove();
    }

    hide = () => {
      if (this.dragging) return;
      this.line = -1;
      this.handle.hidden = true;
    };

    leave = (event: MouseEvent) => {
      // Moving onto the grip itself is still inside the editor.
      if (this.dragging || this.view.dom.contains(event.relatedTarget as Node | null)) return;
      this.hovering = false;
      this.followCursor();
    };

    /** The line under a pointer height, and whether the pointer is in its lower half. */
    at(clientY: number): { line: number; after: boolean } {
      const { view } = this;
      const block = view.lineBlockAtHeight(clientY - view.documentTop);
      const middle = (block.top + block.bottom) / 2;
      return {
        line: view.state.doc.lineAt(block.from).number - 1,
        after: clientY - view.documentTop > middle,
      };
    }

    hover = (event: MouseEvent) => this.pointer(event.clientY);

    /** The pointer is at a height in the window, or has left it (null). The window reports this
     *  itself when it is inactive and the page gets no mouse events. */
    pointer(clientY: number | null) {
      if (this.dragging) return;
      const { view } = this;
      this.lastY = clientY;
      const height = clientY === null ? -1 : clientY - view.documentTop;
      if (height < 0 || height > view.contentHeight) {
        // Not over the text: the grip goes back to the cursor's line.
        this.hovering = false;
        this.followCursor();
        return;
      }
      this.hovering = true;
      if (!view.state.facet(EditorView.editable)) return this.hide();
      this.place(this.at(clientY ?? 0).line);
    }

    start = (event: PointerEvent) => {
      if (event.button !== 0 || this.line < 0) return;
      event.preventDefault();
      this.handle.setPointerCapture?.(event.pointerId);
      this.dragging = true;
      this.move = null;
      this.view.dom.classList.add("note-dragging");
    };

    track = (event: PointerEvent) => {
      if (!this.dragging) return;
      const { view } = this;
      // Near an edge the note scrolls, so a bullet can be carried past what is on screen.
      const edges = view.scrollDOM.getBoundingClientRect();
      if (event.clientY < edges.top + SCROLL_EDGE) view.scrollDOM.scrollTop -= SCROLL_STEP;
      else if (event.clientY > edges.bottom - SCROLL_EDGE) view.scrollDOM.scrollTop += SCROLL_STEP;
      const { line, after } = this.at(event.clientY);
      const lines = view.state.doc.toString().split("\n");
      this.move = moveItem(lines, this.line, line, after);
      if (!this.move) {
        this.drop.hidden = true;
        return;
      }
      const { doc } = view.state;
      const gap = this.move.gap;
      const y =
        gap >= doc.lines
          ? view.lineBlockAt(doc.length).bottom
          : view.lineBlockAt(doc.line(gap + 1).from).top;
      this.drop.style.top = `${view.documentTop + y - view.dom.getBoundingClientRect().top}px`;
      this.drop.hidden = false;
    };

    finish = () => {
      const move = this.move;
      this.cancel();
      if (move) {
        applyMove(this.view, move);
        this.view.focus();
      }
    };

    cancel = () => {
      this.dragging = false;
      this.move = null;
      this.drop.hidden = true;
      this.handle.hidden = true;
      this.line = -1;
      this.view.dom.classList.remove("note-dragging");
      this.hovering = false;
    };
  },
);

/** A grip beside each bullet that moves it, with the bullets nested under it, when dragged. */
export const dragHandles: Extension = handlesPlugin;
