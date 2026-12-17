// The floating note's editor: plain Markdown text that is drawn styled as you type, like
// Raycast's notes. Headings are larger, "- " shows as a bullet, links are underlined, and the
// Markdown marks (#, **, _) fade away except on the line your cursor is on. The text itself is
// never changed by the styling, so the file stays ordinary Markdown.
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import {
  Annotation,
  Compartment,
  Prec,
  EditorState,
  RangeSetBuilder,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  keymap,
  placeholder,
} from "@codemirror/view";
import { openLink } from "./backend";
import { stateIcon, type Issue } from "./issues";
import { dragHandles, handlesPlugin, inCode } from "./noteDrag";

/** Issues made from the note this session, so their chips show a status. After a restart a chip
 *  shows the plain icon, with the identifier and title kept in the link's own words. */
const knownIssues = new Map<string, Issue>();
export function rememberIssue(issue: Issue): void {
  knownIssues.set(issue.identifier.toUpperCase(), issue);
}

/** An issue in a task app: `…/issue/TAS-4`. */
const TASK_HREF = /\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)\/?(?:[?#].*)?$/;
// One line only: a widget that replaces a line break can't come from a view plugin.
const LINK = /^\[([^\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/;
const PLAIN_ICON =
  '<svg class="chip-icon issue-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

/** A link to an issue drawn as a chip: status icon, identifier and title, like the chat's. */
class IssueChip extends WidgetType {
  constructor(
    readonly id: string,
    readonly title: string,
    readonly href: string,
    readonly stamp: string,
  ) {
    super();
  }
  toDOM(): HTMLElement {
    const chip = document.createElement("a");
    chip.className = "note-issue";
    // No href: a middle-click or Cmd-click on a real link could open it inside the app's window.
    chip.setAttribute("role", "link");
    chip.tabIndex = 0;
    chip.setAttribute("aria-label", `Open task: ${this.id} ${this.title}`.trim());
    const known = knownIssues.get(this.id);
    // Built from fixed shapes in stateIcon, with the colour checked there.
    chip.innerHTML = known ? stateIcon(known.state?.type, known.state?.color) : PLAIN_ICON;
    const id = document.createElement("span");
    id.className = "note-issue-id";
    id.textContent = this.id;
    chip.append(id);
    if (this.title) {
      const title = document.createElement("span");
      title.textContent = ` ${this.title}`;
      chip.append(title);
    }
    const open = () => void openLink(this.href).catch(() => {});
    chip.addEventListener("click", (e) => {
      e.preventDefault();
      open();
    });
    chip.addEventListener("keydown", (e) => {
      if (e.key === "Enter") open();
    });
    return chip;
  }
  eq(other: IssueChip): boolean {
    return other.id === this.id && other.title === this.title && other.stamp === this.stamp;
  }
  /** The chip handles its own clicks; the editor leaves them alone. */
  ignoreEvent(): boolean {
    return true;
  }
}

/** The chip for a Markdown link when it points at an issue, else null. */
function issueChipFor(text: string): IssueChip | null {
  const link = LINK.exec(text);
  const id = link && TASK_HREF.exec(link[2]!)?.[1]?.toUpperCase();
  if (!link || !id) return null;
  const words = link[1]!.trim();
  const rest = words.toUpperCase().startsWith(id) ? words.slice(id.length).trim() : words;
  const known = knownIssues.get(id);
  const title = known?.title ?? rest;
  return new IssueChip(id, title, link[2]!, `${known?.state?.type}|${known?.state?.color}`);
}

/** How many levels deep a bullet is, from the blank space before its marker (a tab is two). */
function depthOf(blank: string): number {
  let n = 0;
  for (const c of blank) n += c === "\t" ? 2 : 1;
  return n;
}

/** A bullet drawn in place of the blank space, the "-", "*" or "+" and the space after it. It
 *  has a fixed width, so a line that wraps can start under its text rather than under the dot. */
class Bullet extends WidgetType {
  constructor(readonly depth: number) {
    super();
  }
  toDOM(): HTMLElement {
    const gutter = document.createElement("span");
    gutter.className = "note-bullet-gutter";
    gutter.style.setProperty("--note-depth", String(this.depth));
    const dot = document.createElement("span");
    dot.className = "note-bullet";
    dot.textContent = this.depth > 0 ? "◦" : "•";
    gutter.append(dot);
    return gutter;
  }
  eq(other: Bullet): boolean {
    return other.depth === this.depth;
  }
}
const HIDDEN = Decoration.replace({});

const LINE_CLASSES: Record<string, string> = {
  ATXHeading1: "note-h1",
  ATXHeading2: "note-h2",
  ATXHeading3: "note-h3",
  ATXHeading4: "note-h3",
  ATXHeading5: "note-h3",
  ATXHeading6: "note-h3",
  Blockquote: "note-quote",
};
const MARK_CLASSES: Record<string, string> = {
  StrongEmphasis: "note-strong",
  Emphasis: "note-em",
  InlineCode: "note-code",
  Strikethrough: "note-strike",
  Link: "note-link",
  URL: "note-link",
};
/** Marks that fade when your cursor isn't on their line. */
const FADING = new Set([
  "HeaderMark",
  "EmphasisMark",
  "CodeMark",
  "QuoteMark",
  "StrikethroughMark",
]);
const URL_PATTERN = /\bhttps?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/g;

/** Enter at the end of a list item starts the next item right below it. The Markdown package's
 *  own Enter adds a blank line when the list is "loose" (any blank line between its items), which
 *  isn't wanted here. Enter on an empty item ends the list. Anything else is left to it. */
export function continueList(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  const m = /^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s+)?/.exec(line.text);
  if (!m || inCode(state, line.from) || sel.head < line.from + m[0].length) return false;
  const lead = m[1] ?? "";
  if (line.text.length === m[0].length) {
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: lead },
      selection: { anchor: line.from + lead.length },
    });
    return true;
  }
  const num = /^(\d+)([.)])$/.exec(m[2] ?? "");
  const marker = num ? `${Number(num[1]) + 1}${num[2]}` : (m[2] ?? "-");
  const insert = `\n${lead}${marker}${m[3]}${m[4] ? "[ ] " : ""}`;
  view.dispatch({
    changes: { from: sel.head, insert },
    selection: { anchor: sel.head + insert.length },
    userEvent: "input",
  });
  return true;
}

function decorate(view: EditorView): DecorationSet {
  const { state } = view;
  const active = new Set<number>();
  for (const r of state.selection.ranges) {
    const from = state.doc.lineAt(r.from).number;
    const to = state.doc.lineAt(r.to).number;
    for (let n = from; n <= to; n++) active.add(n);
  }
  const found: Range<Decoration>[] = [];
  const linked: [number, number][] = [];

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const line = state.doc.lineAt(node.from);
        const lineClass = LINE_CLASSES[node.name];
        if (lineClass) {
          for (let pos = node.from; pos <= node.to;) {
            const l = state.doc.lineAt(pos);
            found.push(Decoration.line({ class: lineClass }).range(l.from));
            pos = l.to + 1;
          }
        }
        const markClass = MARK_CLASSES[node.name];
        if (markClass && node.to > node.from) {
          found.push(Decoration.mark({ class: markClass }).range(node.from, node.to));
          if (node.name === "Link" || node.name === "URL") linked.push([node.from, node.to]);
        }
        // A link to an issue is a chip, until the cursor is on its line and the words show.
        if (node.name === "Link" && !active.has(line.number)) {
          const chip = issueChipFor(state.doc.sliceString(node.from, node.to));
          if (chip) found.push(Decoration.replace({ widget: chip }).range(node.from, node.to));
        }
        if (node.name === "ListMark") {
          const text = state.doc.sliceString(node.from, node.to);
          if (/^[-*+]$/.test(text)) {
            const depth = depthOf(state.doc.sliceString(line.from, node.from));
            // Takes the space after the marker too, when there is one.
            const end = state.doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
            found.push(
              Decoration.line({
                class: "note-li",
                attributes: { style: `--note-depth: ${depth}` },
              }).range(line.from),
              Decoration.replace({ widget: new Bullet(depth) }).range(line.from, end),
            );
          } else {
            found.push(Decoration.mark({ class: "note-number" }).range(node.from, node.to));
          }
        } else if (FADING.has(node.name) && node.to > node.from) {
          if (active.has(line.number)) {
            found.push(Decoration.mark({ class: "note-mark" }).range(node.from, node.to));
          } else {
            // A heading's mark takes the space after it too, so the text lines up flush left.
            const end =
              node.name === "HeaderMark" || node.name === "QuoteMark"
                ? Math.min(node.to + 1, line.to)
                : node.to;
            found.push(HIDDEN.range(node.from, end));
          }
        }
      },
    });
    // Bare addresses aren't links to the Markdown parser; underline them too.
    const text = state.doc.sliceString(from, to);
    for (const m of text.matchAll(URL_PATTERN)) {
      const start = from + (m.index ?? 0);
      const end = start + m[0].length;
      if (!linked.some(([a, b]) => start < b && end > a)) {
        found.push(Decoration.mark({ class: "note-link" }).range(start, end));
      }
    }
  }
  const builder = new RangeSetBuilder<Decoration>();
  found
    .sort((a, b) => a.from - b.from || a.value.startSide - b.value.startSide)
    .forEach((r) => builder.add(r.from, r.to, r.value));
  return builder.finish();
}

const styling = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorate(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.selectionSet) {
        this.decorations = decorate(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Marks a change the app made (a reload), so it isn't mistaken for typing. */
const fromApp = Annotation.define<boolean>();

/** Highlighted text and where it is, in the page's coordinates. */
export interface NoteSelection {
  text: string;
  /** Where the highlight starts and ends in the note's text. */
  from: number;
  to: number;
  /** The middle of the first highlighted line, and its top and bottom edges. */
  x: number;
  top: number;
  bottom: number;
}

export interface NoteEditor {
  view: EditorView;
  /** The highlighted text, or null when nothing (or only blank space) is highlighted. */
  selection(): NoteSelection | null;
  /** Replaces the text (a reload from disk) without reporting it as an edit. */
  setText(text: string): void;
  setEditable(editable: boolean): void;
  /** Types text at the cursor (in place of a selection), with a space in front when it would
   *  run into the word before it. Reported as an edit. */
  insertAtCursor(text: string): void;
  /** Puts `insert` in place of the words at from–to, if they are still `expected` (the note may
   *  have changed meanwhile); otherwise at the cursor. The blank space around the words stays. */
  replaceText(from: number, to: number, expected: string, insert: string): void;
  /** Puts `insert` in place of `find`, only if `find` appears in the note exactly once. If the
   *  note already has `insert` there (the change was made before), nothing is changed. */
  replaceExact(find: string, insert: string): "done" | "already" | "missing" | "ambiguous";
  focus(): void;
  /** Where the pointer is in the window (a height, or null once it has left), for when the
   *  window is inactive and the page gets no mouse events. */
  pointerAt(clientY: number | null): void;
  destroy(): void;
}

export function createNoteEditor(
  parent: HTMLElement,
  options: {
    text: string;
    label: string;
    placeholder?: string;
    editable: boolean;
    onChange: (text: string) => void;
    /** The editor gained or lost the keyboard. */
    onFocusChange?: (focused: boolean) => void;
    /** The highlight changed (or went away). */
    onSelect?: (selection: NoteSelection | null) => void;
  },
): NoteEditor {
  const editable = new Compartment();
  function selectionOf(v: EditorView): NoteSelection | null {
    const { from, to } = v.state.selection.main;
    if (from === to) return null;
    const text = v.state.sliceDoc(from, to);
    if (!text.trim()) return null;
    const start = v.coordsAtPos(from);
    if (!start) return null;
    const end = v.coordsAtPos(to) ?? start;
    // On one line the toolbar sits over the middle of the words; across lines, over the start.
    const sameLine = Math.abs(end.top - start.top) < 2;
    return {
      text,
      from,
      to,
      x: sameLine ? (start.left + end.right) / 2 : start.left,
      top: start.top,
      bottom: end.bottom,
    };
  }
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.text,
      extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        Prec.highest(keymap.of([{ key: "Enter", run: continueList }])),
        markdown({ base: markdownLanguage }),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          "aria-label": options.label,
          spellcheck: "true",
        }),
        editable.of(EditorView.editable.of(options.editable)),
        styling,
        dragHandles,
        placeholder(options.placeholder ?? ""),
        EditorView.updateListener.of((update) => {
          if (update.focusChanged) options.onFocusChange?.(update.view.hasFocus);
          if (update.selectionSet || update.docChanged || update.focusChanged) {
            options.onSelect?.(update.view.hasFocus ? selectionOf(update.view) : null);
          }
          if (update.docChanged && !update.transactions.some((t) => t.annotation(fromApp))) {
            options.onChange(update.state.doc.toString());
          }
        }),
      ],
    }),
  });
  return {
    view,
    selection: () => selectionOf(view),
    setText(text) {
      const current = view.state.doc.toString();
      if (text === current) return;
      const at = Math.min(view.state.selection.main.head, text.length);
      view.dispatch({
        changes: { from: 0, to: current.length, insert: text },
        selection: { anchor: at },
        annotations: fromApp.of(true),
      });
    },
    setEditable(value) {
      view.dispatch({ effects: editable.reconfigure(EditorView.editable.of(value)) });
    },
    insertAtCursor(text) {
      const words = text.trim();
      if (!words) return;
      const { from, to } = view.state.selection.main;
      const before = from > 0 ? view.state.sliceDoc(from - 1, from) : "";
      const added = before && !/\s/.test(before) ? ` ${words}` : words;
      view.dispatch({
        changes: { from, to, insert: added },
        selection: { anchor: from + added.length },
        scrollIntoView: true,
      });
    },
    replaceText(from, to, expected, insert) {
      if (view.state.sliceDoc(from, to) !== expected) {
        this.insertAtCursor(insert);
        return;
      }
      const lead = expected.length - expected.trimStart().length;
      const trail = expected.length - expected.trimEnd().length;
      const start = from + lead;
      const end = to - trail;
      view.dispatch({
        changes: { from: start, to: end, insert },
        selection: { anchor: start + insert.length },
        userEvent: "input",
      });
    },
    replaceExact(find, insert) {
      if (!find) return "missing";
      const doc = view.state.doc.toString();
      const at = doc.indexOf(find);
      if (at < 0) return "missing";
      if (doc.indexOf(find, at + 1) >= 0) return "ambiguous";
      // A change that keeps the old words inside the new ones (crossing out) would match again
      // and wrap them a second time.
      const inside = insert.indexOf(find);
      if (insert !== find && inside >= 0 && doc.startsWith(insert, at - inside)) return "already";
      view.dispatch({
        changes: { from: at, to: at + find.length, insert },
        selection: { anchor: at + insert.length },
        userEvent: "input",
      });
      return "done";
    },
    focus() {
      view.focus();
    },
    pointerAt(clientY) {
      view.plugin(handlesPlugin)?.pointer(clientY);
    },
    destroy() {
      view.destroy();
    },
  };
}
