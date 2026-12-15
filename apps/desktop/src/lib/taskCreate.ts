// Turning a line of a note into an issue in a task app (the floating note's "Create task"): the
// title it starts with, the teams to choose from, the call that makes it, and the link that goes
// back into the note, which the editor draws as a chip.
import { callTool } from "./connectorData";
import { issuesIn, type Issue } from "./issues";
import { isLinear } from "./taskList";

/** A team (or project, for Linear) an issue can be made in. */
export interface Team {
  /** What the app is asked for: a team's key (Task App) or its name (Linear). */
  value: string;
  name: string;
  /** How deep it sits under another team; 0 for a top-level one. */
  depth: number;
}

const LIST_MARK = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;

/** The title a highlight starts with: its first line, without a list mark or checkbox. */
export function titleFrom(text: string): string {
  const first = text.split("\n").find((l) => l.trim()) ?? "";
  return first.replace(LIST_MARK, "").trim();
}

/** What is left of a highlight after its first line, for the description. */
export function detailsFrom(text: string): string {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trim());
  if (at < 0) return "";
  return lines
    .slice(at + 1)
    .join("\n")
    .trim();
}

/** The teams in a `list_teams` answer: a list, or an object holding one. Parents come first. */
export function teamsIn(result: unknown, connection: string): Team[] {
  const found: Team[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 3 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const child of v) walk(child, depth + 1);
      return;
    }
    const o = v as Record<string, unknown>;
    const key = typeof o.key === "string" ? o.key : "";
    const name = typeof o.name === "string" ? o.name : "";
    if (key || name) {
      const level = typeof o.depth === "number" ? o.depth : 0;
      const value = isLinear(connection) ? name || key : key || name;
      found.push({ value, name: name || key, depth: level });
      return;
    }
    for (const child of Object.values(o)) walk(child, depth + 1);
  };
  walk(result, 0);
  return found;
}

/**
 * The Task App's triage inbox isn't in its team list, but it takes issues: one made with no team
 * lands there. This stands for "no team".
 */
export const TRIAGE = "@triage";

/** The teams you can make an issue in, from the connected app. */
export async function loadTeams(connection: string): Promise<Team[]> {
  const teams = teamsIn(await callTool(connection, "list_teams", {}), connection);
  return isLinear(connection) ? teams : [{ value: TRIAGE, name: "Triage", depth: 0 }, ...teams];
}

export interface NewIssue {
  title: string;
  team: string;
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority: number;
  description: string;
  assignToMe: boolean;
  /** A day as `YYYY-MM-DD`, or empty. */
  dueDate: string;
}

/** Makes the issue and returns what the app says it made. */
export async function createIssue(connection: string, input: NewIssue): Promise<Issue> {
  const fields = {
    title: input.title.trim(),
    ...(input.priority > 0 ? { priority: input.priority } : {}),
    ...(input.description.trim() ? { description: input.description.trim() } : {}),
    ...(input.assignToMe ? { assignee: "me" } : {}),
    ...(input.dueDate ? { dueDate: input.dueDate } : {}),
  };
  const made = isLinear(connection)
    ? await callTool(connection, "save_issue", { ...fields, team: input.team })
    : await callTool(connection, "create_issue", {
        ...fields,
        ...(input.team === TRIAGE ? {} : { teamKey: input.team }),
      });
  const issue = issuesIn(typeof made === "string" ? made : JSON.stringify(made))[0];
  if (!issue) throw new Error("The app made the issue but didn't say which one it is.");
  return issue;
}

/** The Markdown link that goes into the note: the editor draws it as a chip. */
export function issueLink(issue: Issue): string {
  const words = `${issue.identifier} ${issue.title}`
    .replace(/[[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return issue.url ? `[${words}](${issue.url})` : words;
}
