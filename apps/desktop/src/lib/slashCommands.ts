// The slash menu in the message box: type "/" at the start of an empty box to pick a command or
// a skill. A command either runs an action at once (open the system prompt), or stays in the box
// as "/name " in the accent colour for you to add words after (/remember I like tea). When you
// send, the command is turned into what the model reads ("Remember that I like tea"), and that
// is also what the chat file keeps. Nothing is sent until you send it.
import type { SkillInfo } from "./backend";

export interface SlashCommand {
  /** What you type after the slash, such as "remember". Lowercase letters, digits and dashes. */
  name: string;
  /** One short line on what it does, shown beside the name. */
  description: string;
  /** Stays in the box as "/name ". When you send, this text goes first and your words follow. */
  insert?: string;
  /** Does something right away instead. */
  run?: () => void;
}

/** Most commands shown at once. */
export const SLASH_LIMIT = 8;

/** The word after the slash when the whole box is just that, else null. */
export function slashQuery(text: string): string | null {
  const m = /^\/([\w-]*)$/.exec(text);
  return m ? (m[1] as string).toLowerCase() : null;
}

/**
 * How many characters at the start of the text are a slash command to draw in the accent colour:
 * "/" and a word, ending at a space or the end. It counts while the menu is open (you are
 * typing one) or when the word is a whole command's name; "/etc/hosts" and a lone "/" in a
 * sentence don't. 0 when there is none.
 */
export function commandLength(text: string, commands: SlashCommand[], menuOpen: boolean): number {
  const m = /^\/[\w-]*(?=\s|$)/.exec(text);
  if (!m) return 0;
  const word = m[0].slice(1).toLowerCase();
  return menuOpen || (word !== "" && commands.some((c) => c.name === word)) ? m[0].length : 0;
}

export type Expansion =
  | { kind: "none" }
  /** A command with nothing after it yet: not ready to send. `name` is the command. */
  | { kind: "incomplete"; name: string }
  | { kind: "expanded"; text: string };

/**
 * What a message becomes when it starts with a command that has words to add: the command's own
 * text, then what you wrote after it. Anything else, including a command that runs an action
 * and a slash that isn't a command, is sent as written.
 */
export function expandCommand(text: string, commands: SlashCommand[]): Expansion {
  const m = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text);
  if (!m) return { kind: "none" };
  const name = (m[1] as string).toLowerCase();
  const command = commands.find((c) => c.name === name && c.insert !== undefined);
  if (!command || command.insert === undefined) return { kind: "none" };
  const rest = (m[2] ?? "").trim();
  return rest
    ? { kind: "expanded", text: `${command.insert}${rest}` }
    : { kind: "incomplete", name };
}

/** Commands whose name starts with the query, then those that contain it in name or description. */
export function filterCommands(commands: SlashCommand[], query: string): SlashCommand[] {
  const starts = commands.filter((c) => c.name.startsWith(query));
  const rest = commands.filter(
    (c) =>
      !c.name.startsWith(query) &&
      (c.name.includes(query) || c.description.toLowerCase().includes(query)),
  );
  return [...starts, ...rest].slice(0, SLASH_LIMIT);
}

/** A skill's name as something you can type: lowercase words joined by dashes. */
export function skillSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * The agent folder's skills as commands, after the app's own. A skill whose name is already a
 * command (or another skill) is left out, so a name never means two things.
 */
export function skillCommands(skills: SkillInfo[], taken: SlashCommand[]): SlashCommand[] {
  const seen = new Set(taken.map((c) => c.name));
  const out: SlashCommand[] = [];
  for (const s of skills) {
    const slug = skillSlug(s.name);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({
      name: slug,
      description: s.description.replace(/\s+/g, " ").trim() || "Use this skill",
      insert: `Use the "${s.name}" skill to `,
    });
  }
  return out;
}
