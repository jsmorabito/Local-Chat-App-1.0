// The slash menu in the floating note: type "/" at the start of a line, or after a space, to pick
// a heading, a mark (bold, italic) or a block (list, quote, code). Picking one writes ordinary
// Markdown, so the file stays plain text. This file holds the list and the text changes; the
// editor (noteEditor.ts) watches for the slash and NoteSlashMenu.svelte draws the list.

export type SlashGroup = "Headings" | "Inline" | "Blocks";

/** How a command changes the note. */
type Effect =
  /** Starts the line with a marker ("## "), in place of any heading, list or quote marker. */
  | { kind: "line"; prefix: string }
  /** Puts text where the slash was, with the cursor `cursor` characters into it. */
  | { kind: "text"; text: string; cursor: number }
  /** Like "text", but on lines of its own: a blank line is added first when words come before. */
  | { kind: "block"; text: string; cursor: number };

export interface NoteCommand {
  id: string;
  group: SlashGroup;
  label: string;
  /** Other words that find it: "todo" finds the checklist. */
  keywords: string;
  /** A few characters drawn in the icon's place. */
  glyph: string;
  /** How the glyph is styled, to hint at what the command does. */
  glyphStyle?: "bold" | "italic" | "strike" | "mono";
  effect: Effect;
}

export const NOTE_COMMANDS: NoteCommand[] = [
  heading(1),
  heading(2),
  heading(3),
  {
    id: "bold",
    group: "Inline",
    label: "Bold",
    keywords: "strong",
    glyph: "B",
    glyphStyle: "bold",
    effect: { kind: "text", text: "****", cursor: 2 },
  },
  {
    id: "italic",
    group: "Inline",
    label: "Italic",
    keywords: "emphasis",
    glyph: "I",
    glyphStyle: "italic",
    effect: { kind: "text", text: "__", cursor: 1 },
  },
  {
    id: "strikethrough",
    group: "Inline",
    label: "Strikethrough",
    keywords: "cross out delete",
    glyph: "S",
    glyphStyle: "strike",
    effect: { kind: "text", text: "~~~~", cursor: 2 },
  },
  {
    id: "code",
    group: "Inline",
    label: "Code",
    keywords: "inline monospace",
    glyph: "<>",
    glyphStyle: "mono",
    effect: { kind: "text", text: "``", cursor: 1 },
  },
  {
    id: "link",
    group: "Inline",
    label: "Link",
    keywords: "url href",
    glyph: "↗",
    effect: { kind: "text", text: "[](https://)", cursor: 1 },
  },
  {
    id: "bullets",
    group: "Blocks",
    label: "Bulleted list",
    keywords: "bullet unordered ul",
    glyph: "•",
    effect: { kind: "line", prefix: "- " },
  },
  {
    id: "numbers",
    group: "Blocks",
    label: "Numbered list",
    keywords: "ordered ol",
    glyph: "1.",
    effect: { kind: "line", prefix: "1. " },
  },
  {
    id: "todo",
    group: "Blocks",
    label: "To-do list",
    keywords: "task checkbox checklist",
    glyph: "☐",
    effect: { kind: "line", prefix: "- [ ] " },
  },
  {
    id: "quote",
    group: "Blocks",
    label: "Quote",
    keywords: "blockquote",
    glyph: "❝",
    effect: { kind: "line", prefix: "> " },
  },
  {
    id: "codeblock",
    group: "Blocks",
    label: "Code block",
    keywords: "fence snippet",
    glyph: "{}",
    glyphStyle: "mono",
    effect: { kind: "block", text: "```\n\n```", cursor: 4 },
  },
  {
    id: "divider",
    group: "Blocks",
    label: "Divider",
    keywords: "rule line separator hr",
    glyph: "—",
    effect: { kind: "block", text: "---\n", cursor: 4 },
  },
];

function heading(level: 1 | 2 | 3): NoteCommand {
  return {
    id: `h${level}`,
    group: "Headings",
    label: `Heading ${level}`,
    keywords: "title header",
    glyph: "H",
    effect: { kind: "line", prefix: `${"#".repeat(level)} ` },
  };
}

/** A slash typed in the note: where it starts, and the word after it. */
export interface SlashTrigger {
  /** Position of the "/" in the note. */
  from: number;
  /** Position after the word typed after it (the cursor). */
  to: number;
  query: string;
}

/**
 * The slash being typed at the cursor, or null. The "/" has to start the line or follow a space,
 * so "https://x" and "and/or" don't open the menu, and the word after it has no spaces.
 */
export function findSlash(lineText: string, lineFrom: number, cursor: number): SlashTrigger | null {
  const before = lineText.slice(0, cursor - lineFrom);
  const m = /(?:^|\s)\/([\w-]*)$/.exec(before);
  if (!m) return null;
  const query = m[1] as string;
  return { from: cursor - query.length - 1, to: cursor, query: query.toLowerCase() };
}

/** The commands one of whose words (in the name or the other words that find it) starts with what
 *  is typed after the slash, name matches first. Only the start of a word counts, so a stray
 *  slash in a sentence ("read /a") doesn't match half the list. */
export function filterNoteCommands(query: string): NoteCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return NOTE_COMMANDS;
  const starts = (c: NoteCommand) => c.label.toLowerCase().startsWith(q) || c.id.startsWith(q);
  const hits = NOTE_COMMANDS.filter(
    (c) =>
      starts(c) ||
      `${c.label} ${c.keywords}`
        .toLowerCase()
        .split(/\s+/)
        .some((w) => w.startsWith(q)),
  );
  return [...hits.filter(starts), ...hits.filter((c) => !starts(c))];
}

export interface SlashEdit {
  /** Changes in positions of the note before the edit. */
  changes: { from: number; to: number; insert: string }[];
  /** Where the cursor goes, in positions of the note after it. */
  cursor: number;
}

/** The marker at the start of a line that a "line" command replaces. */
const LINE_MARKER = /^(\s*)(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s+)?/;

/** The text changes for running a command on the slash at `trigger`, on the line `lineText`. */
export function slashEdit(
  command: NoteCommand,
  trigger: SlashTrigger,
  lineText: string,
  lineFrom: number,
  /** Whether the line above is blank (or there is none). */
  prevBlank = true,
): SlashEdit {
  const { effect } = command;
  const { from, to } = trigger;
  if (effect.kind === "line") {
    const m = LINE_MARKER.exec(lineText);
    const start = lineFrom + (m?.[1]?.length ?? 0);
    const end = lineFrom + (m?.[0].length ?? 0);
    // The marker to replace ends where the slash begins ("- /h1"): one change, not two.
    if (end >= from) {
      return {
        changes: [{ from: start, to, insert: effect.prefix }],
        cursor: start + effect.prefix.length,
      };
    }
    return {
      changes: [
        { from: start, to: end, insert: effect.prefix },
        { from, to, insert: "" },
      ],
      cursor: from - (end - start) + effect.prefix.length,
    };
  }
  const words = lineText.slice(0, from - lineFrom).trim() !== "";
  // A block starts after a blank line: "---" right under words would make them a heading.
  const lead = effect.kind !== "block" ? "" : words ? "\n\n" : prevBlank ? "" : "\n";
  return {
    changes: [{ from, to, insert: lead + effect.text }],
    cursor: from + lead.length + effect.cursor,
  };
}
