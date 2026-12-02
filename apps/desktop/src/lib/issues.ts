// Issues from a task app, as the chat shows them: a chip in the text (status icon, identifier,
// title) and a card for one that was just made. The facts come from the tool results already in
// the chat, so showing an issue never asks the task app again.
import type { Message, ToolPart } from "@local-chat/chat-format";

export interface Issue {
  identifier: string;
  title: string;
  state?: { name: string; type: string; color?: string };
  priority?: number;
  url?: string;
}

const IDENTIFIER = /^[A-Z][A-Z0-9]*-\d+$/;
const COLOR = /^#[0-9a-f]{3,8}$/i;

function asIssue(value: unknown): Issue | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  if (typeof o.identifier !== "string" || !IDENTIFIER.test(o.identifier)) return null;
  if (typeof o.title !== "string" || !o.title.trim()) return null;
  const issue: Issue = { identifier: o.identifier, title: o.title };
  const s = o.state;
  if (s && typeof s === "object") {
    const st = s as Record<string, unknown>;
    if (typeof st.name === "string" && typeof st.type === "string")
      issue.state = {
        name: st.name,
        type: st.type,
        ...(typeof st.color === "string" && COLOR.test(st.color) ? { color: st.color } : {}),
      };
  }
  if (typeof o.priority === "number") issue.priority = o.priority;
  if (typeof o.url === "string") issue.url = o.url;
  return issue;
}

/** Every issue-shaped object in a tool result's JSON, however deep (a list, or one issue). */
export function issuesIn(result: string | undefined): Issue[] {
  if (!result) return [];
  let data: unknown;
  try {
    data = JSON.parse(result);
  } catch {
    return [];
  }
  const found: Issue[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 4 || !v || typeof v !== "object") return;
    const issue = asIssue(v);
    if (issue) found.push(issue);
    for (const child of Object.values(v)) walk(child, depth + 1);
  };
  walk(data, 0);
  return found;
}

/**
 * The issues a chat's tool results mention, by identifier. A later mention updates an earlier
 * one but never blanks a field: an issue listed again inside another one (as its child) has no
 * status, and the status from the earlier list stays.
 */
export function collectIssues(messages: Message[]): Map<string, Issue> {
  const map = new Map<string, Issue>();
  for (const message of messages)
    for (const part of message.parts ?? [])
      if (part.type === "tool")
        for (const i of issuesIn(part.result))
          map.set(i.identifier, { ...map.get(i.identifier), ...i });
  return map;
}

/**
 * Changes only when a tool result is added or its text changes, so the view can rebuild the
 * issues when that happens and not on every token of a reply being written.
 */
export function issuesKey(messages: Message[]): string {
  let count = 0;
  let length = 0;
  for (const message of messages)
    for (const part of message.parts ?? [])
      if (part.type === "tool" && part.result) {
        count++;
        length += part.result.length;
      }
  return `${count}:${length}`;
}

/** The issue a call made, when it's a "create issue" call that worked. */
export function createdIssue(call: ToolPart): Issue | null {
  if (!/(^|[_.:-])create_issue$/.test(call.name) || call.meta.status !== "ok") return null;
  return issuesIn(call.result)[0] ?? null;
}

const PRIORITIES = ["No priority", "Urgent", "High", "Medium", "Low"];
export const priorityName = (p: number | undefined): string => PRIORITIES[p ?? 0] ?? "No priority";

/**
 * The status icon, drawn in the status's own colour: dashed for backlog, a ring for not started,
 * part-filled for started, a tick for done, a cross for cancelled.
 */
export function stateIcon(type: string | undefined, color: string | undefined): string {
  const c = color && COLOR.test(color) ? color : "currentColor";
  const open = `<circle cx="8" cy="8" r="5.5" fill="none" stroke="${c}" stroke-width="1.5"`;
  let inner: string;
  switch (type) {
    case "backlog":
      inner = `${open} stroke-dasharray="2 2.2"/>`;
      break;
    case "started":
      inner = `${open}/><path d="M8 4.5a3.5 3.5 0 0 1 0 7z" fill="${c}"/>`;
      break;
    case "completed":
      inner = `<circle cx="8" cy="8" r="6.2" fill="${c}" stroke="none"/><path d="M5.3 8.2l1.8 1.8 3.4-3.6" fill="none" style="stroke:var(--color-on-accent)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`;
      break;
    case "canceled":
      inner = `<circle cx="8" cy="8" r="6.2" fill="${c}" stroke="none"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" style="stroke:var(--color-on-accent)" stroke-width="1.4" stroke-linecap="round"/>`;
      break;
    default:
      inner = `${open}/>`;
  }
  return `<svg class="chip-icon issue-icon" viewBox="0 0 16 16" aria-hidden="true">${inner}</svg>`;
}
