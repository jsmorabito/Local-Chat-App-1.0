// How a reply's tool calls read in the chat: each run of calls folds into one line ("Worked for 8
// seconds", or what it's doing now), and each call is said in plain words ("Deleted Apollo")
// rather than by its tool name. The calls themselves, input and result, stay one click away.
import type { Part, ToolPart } from "@local-chat/chat-format";
import { catalogEntry } from "./connectorCatalog";

/** A reply's parts with each run of tool calls gathered into one group. */
export type ReplyItem =
  { kind: "text"; key: number; text: string } | { kind: "tools"; key: number; calls: ToolPart[] };

/**
 * Groups consecutive tool calls. Blank text between two calls doesn't split them; text with words
 * in it does. `key` is the index of the item's first part, so a group keeps its place (and stays
 * open) while a reply streams in.
 */
export function groupReply(parts: Part[]): ReplyItem[] {
  const items: ReplyItem[] = [];
  parts.forEach((part, i) => {
    const last = items.at(-1);
    if (part.type === "tool") {
      if (last?.kind === "tools") last.calls.push(part);
      else items.push({ kind: "tools", key: i, calls: [part] });
    } else if (part.type === "text" && part.text.trim()) {
      items.push({ kind: "text", key: i, text: part.text });
    }
  });
  return items;
}

/** A path's last part without `.md`: "Notes/Apollo 11.md" reads "Apollo 11". */
function noteName(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  const last = text.split("/").filter(Boolean).at(-1) ?? text;
  return last.replace(/\.md$/i, "") || "a note";
}

function field(input: unknown, key: string): unknown {
  return input && typeof input === "object" ? (input as Record<string, unknown>)[key] : undefined;
}

function short(text: string, max = 48): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** What a call does, in plain words, as done ("Deleted Apollo") or under way ("Deleting Apollo"). */
export function describeCall(call: ToolPart, underWay = false): string {
  const say = (doing: string, done: string, what = "") =>
    `${underWay ? doing : done}${what ? ` ${what}` : ""}`;
  const input = call.input;
  switch (call.name) {
    case "search_notes": {
      const query = field(input, "query");
      return say(
        "Searching notes",
        "Searched notes",
        typeof query === "string" && query.trim() ? `for “${short(query, 32)}”` : "",
      );
    }
    case "search_chats": {
      const query = field(input, "query");
      return say(
        "Searching past chats",
        "Searched past chats",
        typeof query === "string" && query.trim() ? `for “${short(query, 32)}”` : "",
      );
    }
    case "delegate": {
      const task = field(input, "task");
      return say(
        "Handing a task to a helper",
        "Had a helper work on",
        typeof task === "string" && task.trim() ? `“${short(task, 40)}”` : "a task",
      );
    }
    case "add_schedule": {
      const name = field(input, "name");
      return say(
        "Adding a schedule",
        "Added a schedule",
        typeof name === "string" && name.trim() ? `“${short(name, 32)}”` : "",
      );
    }
    case "memory":
      return say("Updating memory", "Updated memory");
    case "todo":
      return say("Updating the to-do list", "Updated the to-do list");
    case "save_skill": {
      const name = field(input, "name");
      return say(
        "Saving the skill",
        "Saved the skill",
        typeof name === "string" && name.trim() ? `“${short(name, 32)}”` : "",
      );
    }
    case "read_note":
      return say("Reading", "Read", noteName(field(input, "path")));
    case "list_notes": {
      const folder = field(input, "folder");
      if (field(input, "sort") === "modified")
        return say("Finding the newest notes", "Found the newest notes");
      return say(
        "Listing notes",
        "Listed notes",
        typeof folder === "string" && folder.trim() ? `in ${noteName(folder)}` : "",
      );
    }
    case "create_note":
      return say("Creating", "Created", noteName(field(input, "path")));
    case "edit_note":
      return say("Editing", "Edited", noteName(field(input, "path")));
    case "move_note":
      return say(
        "Moving",
        "Moved",
        `${noteName(field(input, "from"))} to ${noteName(field(input, "to"))}`,
      );
    case "delete_note":
      return say("Deleting", "Deleted", noteName(field(input, "path")));
    case "run_command": {
      const command = field(input, "command");
      return say("Running", "Ran", typeof command === "string" ? `“${short(command)}”` : "");
    }
    case "process_start": {
      const command = field(input, "command");
      return say(
        "Starting in the background",
        "Started in the background",
        typeof command === "string" ? `“${short(command)}”` : "",
      );
    }
    case "process_read":
      return say("Reading a background command", "Read a background command");
    case "process_list":
      return say("Listing background commands", "Listed background commands");
    case "process_stop":
      return say("Stopping a background command", "Stopped a background command");
    // Claude Code's own tools, which the Code page shows.
    case "Bash": {
      const command = field(input, "command");
      return say("Running", "Ran", typeof command === "string" ? `“${short(command)}”` : "");
    }
    case "Read":
      return say("Reading", "Read", noteName(field(input, "file_path")));
    case "Edit":
      return say("Editing", "Edited", noteName(field(input, "file_path")));
    case "Write":
      return say("Writing", "Wrote", noteName(field(input, "file_path")));
    case "web_search": {
      const query = field(input, "query");
      return say(
        "Searching the web for",
        "Searched the web for",
        typeof query === "string" ? `“${short(query)}”` : "",
      );
    }
    case "browser_open": {
      const url = field(input, "url");
      return say("Opening", "Opened", typeof url === "string" ? short(url) : "a page");
    }
    case "browser_read":
      return say("Reading the page", "Read the page");
    case "browser_click":
      return say("Clicking", "Clicked", "on the page");
    case "browser_type":
      return say("Typing", "Typed", "on the page");
    case "close_window":
      return say("Closing the window", "Closed the window");
    case "suggest_replies":
      return say("Suggesting replies", "Suggested replies");
    case "list_connections":
      return say("Checking connections", "Checked connections");
    case "offer_connection": {
      const id = field(input, "id");
      const name = (typeof id === "string" && catalogEntry(id)?.name) || "a service";
      return say(`Suggesting ${name}`, `Suggested connecting ${name}`);
    }
    default:
      // An MCP tool or one this list doesn't know: its name, in words.
      return say("Using", "Used", call.name.replace(/[_-]+/g, " ").trim());
  }
}

/**
 * While a reply streams: its tools are done and it hasn't written anything since, so the model is
 * thinking (a running call says so in its own line instead).
 */
export function thinkingAfterTools(parts: Part[]): boolean {
  if (parts.some((p) => p.type === "tool" && (p.meta.status ?? "pending") === "pending"))
    return false;
  const last = parts.at(-1);
  return !(last?.type === "text" && last.text.trim());
}

/** What a call acts on, to tell a retry from a different call: its note (by name, so a corrected
 * folder still counts), or else its whole input. */
function target(call: ToolPart): string {
  const path = field(call.input, "path") ?? field(call.input, "from");
  if (typeof path === "string" && path.trim()) return `note:${noteName(path).toLowerCase()}`;
  return `input:${JSON.stringify(call.input ?? null)}`;
}

/** A failed call the model then tried again and got right: the same tool on the same thing,
 * later in the run. A success on something else doesn't hide the failure. */
export function wasRetried(calls: ToolPart[], index: number): boolean {
  const call = calls[index];
  if (call?.meta.status !== "error") return false;
  const what = target(call);
  return calls
    .slice(index + 1)
    .some((c) => c.name === call.name && c.meta.status === "ok" && target(c) === what);
}

const PROBLEMS: Array<[string, string]> = [
  ["error", "failed"],
  ["denied", "denied"],
  ["blocked", "blocked"],
  ["cancelled", "cancelled"],
];

function seconds(calls: ToolPart[]): number | null {
  const starts = calls.map((c) => Date.parse(String(c.meta.time ?? "")));
  const ends = calls.map((c) => Date.parse(String(c.meta.ended ?? "")));
  if (starts.some(Number.isNaN) || ends.some(Number.isNaN)) return null;
  const span = (Math.max(...ends) - Math.min(...starts)) / 1000;
  return span >= 0 ? Math.max(1, Math.round(span)) : null;
}

/**
 * The run's one line. Under way: what it's doing now. Finished: how long it took (or how many
 * calls, for chats saved before calls had an end time), plus anything that went wrong and stayed
 * wrong, so a problem isn't hidden inside the fold.
 */
export function summarize(calls: ToolPart[]): { text: string; problems: string; working: boolean } {
  const pending = calls.filter((c) => (c.meta.status ?? "pending") === "pending");
  const counts = new Map<string, number>();
  calls.forEach((c, i) => {
    const status = String(c.meta.status ?? "");
    if (wasRetried(calls, i)) return;
    const word = PROBLEMS.find(([s]) => s === status)?.[1];
    if (word) counts.set(word, (counts.get(word) ?? 0) + 1);
  });
  const flagged = calls.filter((c) => c.meta.flagged).length;
  if (flagged) counts.set("flagged", flagged);
  const problems = [...counts].map(([word, n]) => `${n} ${word}`).join(" · ");
  if (pending.length > 0) {
    return { text: `${describeCall(pending.at(-1)!, true)}…`, problems, working: true };
  }
  const took = seconds(calls);
  const text =
    took !== null
      ? `Worked for ${took} second${took === 1 ? "" : "s"}`
      : `Used ${calls.length} tool${calls.length === 1 ? "" : "s"}`;
  return { text, problems, working: false };
}
