// The floating note's editor: plain Markdown text that is drawn styled as you type, like
// Raycast's notes. Headings are larger, "- " shows as a bullet, links are underlined, and the
// Markdown marks (#, **, _) fade away except on the line your cursor is on. The text itself is
// never changed by the styling, so the file stays ordinary Markdown.
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  codeFolding,
  foldEffect,
  foldService,
  foldedRanges,
  syntaxTree,
  unfoldEffect,
} from "@codemirror/language";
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
import { findSlash, slashEdit, type NoteCommand, type SlashTrigger } from "./noteSlash";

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
  /** `checked` is null for a plain bullet, else the state of the to-do's box. */
  constructor(
    readonly depth: number,
    readonly checked: boolean | null = null,
  ) {
    super();
  }
  toDOM(view: EditorView): HTMLElement {
    const gutter = document.createElement("span");
    gutter.className = "note-bullet-gutter";
    gutter.style.setProperty("--note-depth", String(this.depth));
    if (this.checked === null) {
      const dot = document.createElement("span");
      dot.className = this.depth > 0 ? "note-bullet note-bullet-nested" : "note-bullet";
      gutter.append(dot);
      return gutter;
    }
    const box = document.createElement("span");
    box.className = this.checked ? "note-check note-check-on" : "note-check";
    box.setAttribute("role", "checkbox");
    box.setAttribute("aria-checked", String(this.checked));
    box.setAttribute("aria-label", "Done");
    // Pressing it must not move the cursor or take the keyboard.
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", () => toggleTodo(view, view.posAtDOM(gutter)));
    gutter.append(box);
    return gutter;
  }
  eq(other: Bullet): boolean {
    return other.depth === this.depth && other.checked === this.checked;
  }
  /** The box handles its own clicks; the editor leaves them alone. */
  ignoreEvent(): boolean {
    return true;
  }
}

/** Ticks or unticks the to-do on the line at `pos`. */
function toggleTodo(view: EditorView, pos: number): void {
  const line = view.state.doc.lineAt(pos);
  const m = /^(\s*[-*+]\s+\[)([ xX])(\])/.exec(line.text);
  if (!m) return;
  const at = line.from + (m[1] as string).length;
  view.dispatch({
    changes: { from: at, to: at + 1, insert: m[2] === " " ? "x" : " " },
    userEvent: "input",
  });
}
/** A divider ("---" on a line of its own), drawn as a thin line across the note. */
class Rule extends WidgetType {
  toDOM(): HTMLElement {
    const rule = document.createElement("span");
    rule.className = "note-rule";
    return rule;
  }
  eq(): boolean {
    return true;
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

const HEADING = /^(#{1,6})\s/;

/** What folding the heading on `line` hides: everything under it up to the next heading of the
 *  same or a higher level, without the blank lines before that. Null when nothing is under it. */
function headingFold(
  state: EditorState,
  line: { number: number; from: number; to: number; text: string },
): { from: number; to: number } | null {
  const m = HEADING.exec(line.text);
  if (!m || inCode(state, line.from)) return null;
  const level = (m[1] as string).length;
  const { doc } = state;
  let last = line.number;
  for (let n = line.number + 1; n <= doc.lines; n++) {
    const l = doc.line(n);
    const h = HEADING.exec(l.text);
    if (h && (h[1] as string).length <= level && !inCode(state, l.from)) break;
    if (l.text.trim() !== "") last = n;
  }
  return last === line.number ? null : { from: line.to, to: doc.line(last).to };
}

/** The folded range that starts at the end of `line`, if the heading there is folded. */
function foldedAt(state: EditorState, lineTo: number): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  foldedRanges(state).between(lineTo, lineTo, (from, to) => {
    if (from === lineTo) found = { from, to };
  });
  return found;
}

/** Folds or unfolds the heading whose line holds `pos`. */
function toggleFold(view: EditorView, pos: number): void {
  const line = view.state.doc.lineAt(pos);
  const folded = foldedAt(view.state, line.to);
  if (folded) {
    view.dispatch({ effects: unfoldEffect.of(folded) });
    return;
  }
  const range = headingFold(view.state, line);
  if (!range) return;
  // A cursor inside the lines about to be hidden moves to the end of the heading, so typing
  // can't change text you can't see.
  const { anchor, head } = view.state.selection.main;
  const inside = (pos: number) => pos > range.from && pos <= range.to;
  view.dispatch({
    effects: foldEffect.of(range),
    ...(inside(anchor) || inside(head) ? { selection: { anchor: range.from } } : {}),
  });
}

/** The arrow in the margin beside a heading that folds or unfolds what is under it. */
class FoldToggle extends WidgetType {
  constructor(readonly folded: boolean) {
    super();
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement("span");
    el.className = "note-fold";
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", this.folded ? "Expand section" : "Collapse section");
    el.setAttribute("aria-expanded", String(!this.folded));
    el.textContent = this.folded ? "▸" : "▾";
    // Pressing it must not move the cursor or take the keyboard.
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("click", () => toggleFold(view, view.posAtDOM(el)));
    return el;
  }
  eq(other: FoldToggle): boolean {
    return other.folded === this.folded;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

/** What stands in for the lines a folded heading hides: nothing. The arrow shows it is folded. */
function foldedDots(): HTMLElement {
  return document.createElement("span");
}

/** The "# " of a heading is never shown, so the cursor can't stop inside it. */
const headingMarks = EditorView.atomicRanges.of((view) => {
  const builder = new RangeSetBuilder<Decoration>();
  syntaxTree(view.state).iterate({
    enter: (node) => {
      if (node.name !== "HeaderMark" || node.to <= node.from) return;
      if (!node.node.parent?.name.startsWith("ATXHeading")) return;
      const line = view.state.doc.lineAt(node.from);
      builder.add(node.from, Math.min(node.to + 1, line.to), HIDDEN);
    },
  });
  return builder.finish();
});

/** A cursor placed before a heading's hidden "# " (Home, a click left of the text) moves to just
 *  after it, so typing can't land in front of the "#" and quietly undo the heading. */
const keepAfterMark = EditorState.transactionFilter.of((tr) => {
  if (tr.docChanged || !tr.selection || !tr.selection.main.empty) return tr;
  const head = tr.selection.main.head;
  const line = tr.newDoc.lineAt(head);
  const m = HEADING.exec(line.text);
  if (!m || head !== line.from || line.text.length <= m[0].length || inCode(tr.state, line.from)) {
    return tr;
  }
  return [tr, { selection: { anchor: line.from + m[0].length } }];
});

/** Backspace at the start of a heading's words takes the heading away (its "#" is hidden). */
export function removeHeading(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  const m = HEADING.exec(line.text);
  if (!m || inCode(state, line.from) || sel.head !== line.from + m[0].length) return false;
  view.dispatch({
    changes: { from: line.from, to: sel.head },
    selection: { anchor: line.from },
    userEvent: "delete.backward",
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
        // A heading with something under it gets an arrow to fold it.
        if (/^ATXHeading[1-6]$/.test(node.name) && headingFold(state, line)) {
          found.push(
            Decoration.widget({
              widget: new FoldToggle(foldedAt(state, line.to) !== null),
              side: -1,
            }).range(line.from),
          );
        }
        // A divider shows as a line, until the cursor is on it and the dashes show.
        if (node.name === "HorizontalRule" && node.to > node.from) {
          found.push(
            active.has(line.number)
              ? Decoration.mark({ class: "note-mark" }).range(node.from, node.to)
              : Decoration.replace({ widget: new Rule() }).range(node.from, node.to),
          );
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
            // "- [ ] " is a to-do: the box takes the bullet's place, and the "[ ]" is hidden.
            const todo = /^\[([ xX])\](?: |$)/.exec(state.doc.sliceString(end, line.to));
            const done = todo ? todo[1] !== " " : null;
            found.push(
              Decoration.line({
                class: todo ? (done ? "note-li note-done" : "note-li note-todo") : "note-li",
                attributes: { style: `--note-depth: ${depth}` },
              }).range(line.from),
              Decoration.replace({ widget: new Bullet(depth, done) }).range(
                line.from,
                todo ? end + todo[0].length : end,
              ),
            );
          } else {
            found.push(Decoration.mark({ class: "note-number" }).range(node.from, node.to));
          }
        } else if (FADING.has(node.name) && node.to > node.from) {
          // A heading's "#" stays hidden even with the cursor on it; other marks show there.
          const atxMark =
            node.name === "HeaderMark" && node.node.parent?.name.startsWith("ATXHeading");
          if (active.has(line.number) && !atxMark) {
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
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        foldedRanges(update.state) !== foldedRanges(update.startState)
      ) {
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

/** A slash being typed, and where it is in the page's coordinates, for placing the menu. */
export interface NoteSlash extends SlashTrigger {
  x: number;
  top: number;
  bottom: number;
}

/** A key the slash menu takes while it is open. */
export type SlashKey = "up" | "down" | "pick" | "close";

export interface NoteEditor {
  view: EditorView;
  /** Runs a slash command on the slash being typed. */
  runSlash(command: NoteCommand): void;
  /** Closes the slash menu until the slash is typed again. */
  dismissSlash(): void;
  /** The slash being typed now, with where it is on screen, or null. */
  currentSlash(): NoteSlash | null;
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
    /** A slash is being typed (or isn't any more). */
    onSlash?: (slash: NoteSlash | null) => void;
    /** A key pressed while the slash menu is open; true when the menu took it. */
    onSlashKey?: (key: SlashKey) => boolean;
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
  /** Where the slash was when the menu was closed with Esc; it stays closed until that goes. */
  let hushed = -1;
  function triggerOf(v: EditorState): SlashTrigger | null {
    const sel = v.selection.main;
    if (!sel.empty) return null;
    const line = v.doc.lineAt(sel.head);
    const found = findSlash(line.text, line.from, sel.head);
    return found && !inCode(v, found.from) ? found : null;
  }
  function slashOf(v: EditorView): NoteSlash | null {
    const found = v.hasFocus ? triggerOf(v.state) : null;
    if (!found || found.from === hushed) {
      if (!found) hushed = -1;
      return null;
    }
    const at = v.coordsAtPos(found.from) ?? { left: 0, top: 0, bottom: 0 };
    return { ...found, x: at.left, top: at.top, bottom: at.bottom };
  }
  const SLASH_KEYS: Record<string, SlashKey> = {
    ArrowUp: "up",
    ArrowDown: "down",
    Enter: "pick",
    Tab: "pick",
    Escape: "close",
  };
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.text,
      extensions: [
        history(),
        // The slash menu takes the arrows, Enter, Tab and Esc while it is open.
        Prec.highest(
          EditorView.domEventHandlers({
            keydown(event) {
              const key = SLASH_KEYS[event.key];
              if (!key || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
                return false;
              }
              if (!options.onSlashKey?.(key)) return false;
              event.preventDefault();
              // Esc closes the menu, not the window behind it.
              event.stopPropagation();
              return true;
            },
          }),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        Prec.highest(
          keymap.of([
            { key: "Enter", run: continueList },
            { key: "Backspace", run: removeHeading },
          ]),
        ),
        foldService.of((state, from) => headingFold(state, state.doc.lineAt(from))),
        codeFolding({ placeholderDOM: foldedDots }),
        headingMarks,
        keepAfterMark,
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
            // Edits elsewhere move where the closed slash is.
            if (hushed >= 0) hushed = update.changes.mapPos(hushed, 1);
            options.onSlash?.(slashOf(update.view));
            options.onSelect?.(update.view.hasFocus ? selectionOf(update.view) : null);
          }
          if (update.docChanged) {
            // A fold whose heading is no longer one (its "#" was removed) is opened again.
            const stale: { from: number; to: number }[] = [];
            const { state } = update;
            foldedRanges(state).between(0, state.doc.length, (from, to) => {
              if (!headingFold(state, state.doc.lineAt(from))) stale.push({ from, to });
            });
            if (stale.length) {
              queueMicrotask(() =>
                view.dispatch({ effects: stale.map((r) => unfoldEffect.of(r)) }),
              );
            }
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
    runSlash(command) {
      const found = triggerOf(view.state);
      if (!found) return;
      const line = view.state.doc.lineAt(found.from);
      const prev = line.number > 1 ? view.state.doc.line(line.number - 1).text : "";
      const edit = slashEdit(command, found, line.text, line.from, prev.trim() === "");
      view.dispatch({
        changes: edit.changes,
        selection: { anchor: edit.cursor },
        scrollIntoView: true,
        userEvent: "input",
      });
      view.focus();
    },
    currentSlash: () => slashOf(view),
    dismissSlash() {
      hushed = triggerOf(view.state)?.from ?? -1;
      options.onSlash?.(null);
    },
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
