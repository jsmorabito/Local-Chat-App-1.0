// The plain checklist of the Tasks view. It is a Markdown file of `- [ ] item` lines,
// Notes/Checklist.md in your agent folder (or your first chat folder until you choose one), so
// Obsidian shows it as ticks too. Every change reads the file first and writes it back only if it hasn't changed since,
// so an edit made elsewhere in between isn't lost.
import { agentLibrary } from "./agentFolder";
import { chatLibraries, createChat, getSettings, readChat, trashChat, writeChat } from "./backend";
import { parseDate, startOfDay, ymd } from "./agenda";

const FOLDER = "Notes";
const NAME = "Checklist";
const PATH = `${FOLDER}/${NAME}.md`;
const LINE = /^(\s*[-*] \[)([ xX])(\] )(.*)$/;
const MISSING = /no such (file|chat)|not found|os error 2\b/i;

/** A due day written the way Obsidian's Tasks plugin does: `📅 2026-12-08`, at the end of an item. */
const DUE = /\s*📅\s*(\d{4}-\d{2}-\d{2})\s*$/;

export interface Item {
  /** The line it sits on, which is how a change finds it. */
  line: number;
  /** What it says, without its due day. */
  text: string;
  /** Its text as written in the file, due day included; a change checks the line still says this. */
  raw: string;
  /** The Obsidian block id at the end of the line (`^abc`), which stays when it is reworded. */
  ref?: string;
  due: Date | null;
  /** Details written under it: the indented lines that follow it, without their indent. */
  notes: string;
  /** Web addresses it points to, written as `🔗 <address>` lines among its details. */
  links: string[];
  done: boolean;
}

/** A block id at the very end of a line, as Obsidian writes them. */
const REF = /(?:^|\s+)\^([A-Za-z0-9-]+)$/;

const LINK_LINE = /^🔗\s*(\S+)\s*$/;

/** The details lines split into the links among them and the rest. */
function splitBlock(rows: string[]): { links: string[]; notes: string } {
  const links: string[] = [];
  const rest: string[] = [];
  for (const r of rows) {
    const m = LINK_LINE.exec(r.replace(/^(\t| {2})/, ""));
    if (m) links.push(m[1]!);
    else rest.push(r);
  }
  return { links, notes: noteText(rest) };
}

/** A line of details: indented, and neither another item nor a sub-list you wrote yourself. */
const NOTE = /^(\t| {2,})/;
const LIST_MARKER = /^(\s*)([-*+]|\d+[.)])(\s)/;
const isNote = (row: string) =>
  NOTE.test(row) && !LINE.test(row) && !LIST_MARKER.test(row.replace(/^(\t| {2})/, ""));

/** The last line that belongs to the item on `line`: its details run on while lines are indented. */
function blockEnd(lines: string[], line: number): number {
  let end = line;
  while (end + 1 < lines.length && isNote(lines[end + 1]!)) end++;
  return end;
}

/** A details line that starts like a list is saved with a backslash, so it stays details. */
const noteText = (rows: string[]) =>
  rows
    .map((r) => r.replace(/^(\t| {2})/, "").replace(/^\\(?=([-*+]|\d+[.)])\s)/, ""))
    .join("\n")
    .trim();

/** Details as lines under an item, indented by two spaces so Obsidian keeps them with it. */
const noteLines = (notes: string) =>
  notes.trim() === ""
    ? []
    : notes
        .trim()
        .split("\n")
        .map((r) => `  ${r.replace(/^(?=([-*+]|\d+[.)])\s)/, "\\")}`);

export function parseChecklist(text: string): Item[] {
  const items: Item[] = [];
  const lines = text.split("\n");
  lines.forEach((row, line) => {
    const m = LINE.exec(row);
    if (!m || !m[4]!.trim()) return;
    const raw = m[4]!.trim();
    const ref = REF.exec(raw)?.[1];
    // A line that is nothing but an id has no words of its own, so it is shown as written.
    const body = raw.replace(REF, "") || raw;
    const day = DUE.exec(body);
    const due = day ? (parseDate(day[1]!, true)?.date ?? null) : null;
    items.push({
      line,
      text: day && due ? body.replace(DUE, "").trim() || body : body,
      raw,
      ...(ref && body !== raw ? { ref } : {}),
      due: due ? startOfDay(due) : null,
      ...splitBlock(lines.slice(line + 1, blockEnd(lines, line) + 1)),
      done: m[2] !== " ",
    });
  });
  return items;
}

export const withItem = (text: string, item: string): string =>
  `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}- [ ] ${item}\n`;

/** What a stretch of a note becomes as checklist items: one per line, without the bullet, tick or
 *  heading mark it started with. Blank lines are skipped. */
export function itemsFromText(text: string): string[] {
  return text
    .split("\n")
    .map((row) =>
      row
        .replace(/^\s*(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|#{1,6}\s+|>\s*)/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

/** The text with each of these added as an open item. */
export const withItems = (text: string, items: string[]): string =>
  items.reduce((t, item) => withItem(t, item), text);

/** Whether the line the item was read from still says what it did. */
export function itemMatches(text: string, item: Item): boolean {
  const m = LINE.exec(text.split("\n")[item.line] ?? "");
  return !!m && m[4]!.trim() === item.raw;
}

/** The text with one item ticked or unticked, or removed (with its details). A line that no longer fits is left. */
export function changeItem(text: string, item: Item, change: "toggle" | "remove"): string {
  const lines = text.split("\n");
  const m = LINE.exec(lines[item.line] ?? "");
  if (!m || m[4]!.trim() !== item.raw) return text;
  if (change === "remove") lines.splice(item.line, blockEnd(lines, item.line) - item.line + 1);
  else lines[item.line] = `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}${m[4]}`;
  return lines.join("\n");
}

export interface ItemEdit {
  text?: string;
  notes?: string;
  links?: string[];
  /** A day, or null to clear it. */
  due?: Date | null;
  /** The block id the line ends with. */
  ref?: string;
}

/** The text with one item's words, details or due day changed. A line that no longer fits is left. */
export function withItemEdit(text: string, item: Item, edit: ItemEdit): string {
  const lines = text.split("\n");
  const m = LINE.exec(lines[item.line] ?? "");
  if (!m || m[4]!.trim() !== item.raw) return text;
  const end = blockEnd(lines, item.line);
  const words = (edit.text ?? item.text).trim() || item.text;
  const due = edit.due === undefined ? item.due : edit.due;
  const ref = edit.ref ?? item.ref;
  const first = `${m[1]}${m[2]}${m[3]}${words}${due ? ` 📅 ${ymd(startOfDay(due))}` : ""}${ref ? ` ^${ref}` : ""}`;
  const rest =
    edit.notes === undefined && edit.links === undefined
      ? lines.slice(item.line + 1, end + 1)
      : [
          ...(edit.links ?? item.links).map((l) => `  🔗 ${l}`),
          ...noteLines(edit.notes ?? item.notes),
        ];
  lines.splice(item.line, end - item.line + 1, first, ...rest);
  return lines.join("\n");
}

/** The text with one item's due day set, or cleared when `day` is null. */
export const withItemDue = (text: string, item: Item, day: Date | null): string =>
  withItemEdit(text, item, { due: day });

/** The key of the checklist note, for opening it in the main window. */
export async function checklistKey(): Promise<string> {
  return `${await library()}/${PATH}`;
}

/** The text without its ticked items and their details. */
export function withoutDone(text: string): string {
  const out: string[] = [];
  let skipping = false;
  for (const row of text.split("\n")) {
    const m = LINE.exec(row);
    if (m) skipping = m[2] !== " ";
    else if (!(skipping && isNote(row))) skipping = false;
    if (!skipping) out.push(row);
  }
  return out.join("\n");
}

/** The file's text, or null when there isn't one. */
async function textAt(lib: string): Promise<string | null> {
  try {
    return (await readChat(lib, PATH)).text;
  } catch (e) {
    if (MISSING.test(String(e))) return null;
    throw e;
  }
}

/** One move at a time, so two readers can't both copy the file. */
let moving: Promise<void> | null = null;

/**
 * The checklist used to be in the first chat folder. It moves to the agent folder, unless there is
 * one there already, in which case nothing moves.
 */
async function move(from: string, to: string): Promise<void> {
  if ((await textAt(to)) !== null) return;
  const old = await textAt(from);
  if (old === null) return;
  await createChat(to, FOLDER, NAME, old);
  // To the folder's .trash. If that fails there are two copies, and only the new one is used.
  await trashChat(from, PATH, null, false).catch(() => {});
}

async function library(): Promise<string> {
  const { settings } = await getSettings();
  const first = chatLibraries(settings.libraries)[0]?.id;
  const id = agentLibrary(settings)?.id ?? first;
  if (!id) throw new Error("Choose an agent folder in Settings to keep a checklist.");
  if (first && first !== id) {
    moving ??= move(first, id).finally(() => (moving = null));
    await moving;
  }
  return id;
}

/** The checklist's text; empty when there isn't one yet. */
export async function readChecklist(): Promise<string> {
  return (await textAt(await library())) ?? "";
}

/** Applies a change to the file as it is now. Tries again if the file changed under it. */
export async function updateChecklist(change: (text: string) => string): Promise<string> {
  const lib = await library();
  for (let attempt = 0; attempt < 3; attempt++) {
    let current: { text: string; version: string } | null = null;
    try {
      current = await readChat(lib, PATH);
    } catch (e) {
      if (!MISSING.test(String(e))) throw e;
    }
    const next = change(current?.text ?? "");
    if (!current) {
      await createChat(lib, FOLDER, NAME, next);
      return next;
    }
    if (next === current.text) return next;
    const result = await writeChat(lib, PATH, next, current.version);
    if (result.status !== "conflict") return next;
  }
  throw new Error("The checklist keeps changing. Try again.");
}
