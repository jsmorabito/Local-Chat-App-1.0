// A plain checklist for the Tasks view when no task connector is connected. It is a Markdown file
// of `- [ ] item` lines in your first chat folder (Notes/Checklist.md), so Obsidian shows it as
// ticks too. Every change reads the file first and writes it back only if it hasn't changed since,
// so an edit made elsewhere in between isn't lost.
import { chatLibraries, createChat, getSettings, readChat, writeChat } from "./backend";

const FOLDER = "Notes";
const NAME = "Checklist";
const PATH = `${FOLDER}/${NAME}.md`;
const LINE = /^(\s*[-*] \[)([ xX])(\] )(.*)$/;
const MISSING = /no such (file|chat)|not found|os error 2\b/i;

export interface Item {
  /** The line it sits on, which is how a change finds it. */
  line: number;
  text: string;
  done: boolean;
}

export function parseChecklist(text: string): Item[] {
  const items: Item[] = [];
  text.split("\n").forEach((raw, line) => {
    const m = LINE.exec(raw);
    if (m && m[4]!.trim()) items.push({ line, text: m[4]!.trim(), done: m[2] !== " " });
  });
  return items;
}

export const withItem = (text: string, item: string): string =>
  `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}- [ ] ${item}\n`;

/** The text with one item ticked or unticked, or removed. A line that no longer fits is left. */
export function changeItem(text: string, item: Item, change: "toggle" | "remove"): string {
  const lines = text.split("\n");
  const m = LINE.exec(lines[item.line] ?? "");
  if (!m || m[4]!.trim() !== item.text) return text;
  if (change === "remove") lines.splice(item.line, 1);
  else lines[item.line] = `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}${m[4]}`;
  return lines.join("\n");
}

/** The text without its ticked items. */
export const withoutDone = (text: string): string =>
  text
    .split("\n")
    .filter((raw) => {
      const m = LINE.exec(raw);
      return !(m && m[2] !== " ");
    })
    .join("\n");

async function library(): Promise<string> {
  const { settings } = await getSettings();
  const id = chatLibraries(settings.libraries)[0]?.id;
  if (!id) throw new Error("Add a chat folder in Settings to keep a checklist.");
  return id;
}

/** The checklist's text; empty when there isn't one yet. */
export async function readChecklist(): Promise<string> {
  const lib = await library();
  try {
    return (await readChat(lib, PATH)).text;
  } catch (e) {
    if (MISSING.test(String(e))) return "";
    throw e;
  }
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
