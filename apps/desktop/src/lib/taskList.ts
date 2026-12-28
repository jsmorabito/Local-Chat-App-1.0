// Your open issues for the floating window's Tasks view: reading them from the task connectors,
// grouping them by day, and making or finishing one, through whichever task connectors you have
// connected (lib/connectorData.ts). The Task App's tools follow its own tool descriptions;
// Linear's follow its documentation. Neither has been run against a real account.
import type { WidgetTool, McpServer } from "./backend";
import { DUE, firstOf, isDone, parseDate, startOfDay, ymd } from "./agenda";
import { MAX_AT_ONCE, callTool, mapLimit } from "./connectorData";

export interface Task {
  /** Unique across connectors. */
  key: string;
  identifier: string;
  title: string;
  due: Date | null;
  /** Its description, as far as the app sent it. */
  description: string;
  /** The repository (GitHub) or team (Linear, Task App) it belongs to, for the filter menu. */
  scope: string;
  /** When it was finished, for the recently completed list. */
  completedAt: Date | null;
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority: number;
  statusType: string;
  url: string;
  connection: string;
}

/** The value of the "new tasks go to" setting that means this app's own checklist. */
export const LOCAL_TASKS = "local";

const IDENTIFIER = /^[A-Z][A-Z0-9]*-\d+$/;
export const isLinear = (connection: string) => /linear/i.test(connection);
export const isGitHub = (connection: string) => /github/i.test(connection);

/** GitHub issues can't be finished or given a due date from here; the app only reads them. */
export const canFinish = (task: Task) => !isGitHub(task.connection);
export const canSetDue = (task: Task) => !isGitHub(task.connection);

const GITHUB_URL = /github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)/;

/** An issue in GitHub's search answer, or null if the value isn't one. */
function asGitHubTask(value: unknown, connection: string, done: boolean): Task | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  if (typeof o.number !== "number" || typeof o.title !== "string" || !o.title.trim()) return null;
  const url = String(o.html_url ?? o.url ?? "");
  const fromUrl = GITHUB_URL.exec(url);
  const repoUrl = String(o.repository_url ?? "")
    .split("/")
    .slice(-2)
    .join("/");
  const repo = fromUrl?.[1] ?? (repoUrl.includes("/") ? repoUrl : "");
  // An answer that says neither state nor closing time is taken to match what was asked for.
  const known = o.state != null || o.closed_at != null;
  const closed = known ? /^closed$/i.test(String(o.state ?? "")) || !!o.closed_at : done;
  if (closed !== done) return null;
  const finishedRaw = o.closed_at ? parseDate(o.closed_at)?.date : null;
  return {
    key: `${connection}/${repo}#${o.number}`,
    identifier: `${repo.split("/")[1] ?? repo}#${o.number}`,
    title: o.title.trim(),
    due: null,
    description: typeof o.body === "string" ? o.body : "",
    scope: repo,
    completedAt: finishedRaw ?? null,
    priority: 0,
    statusType: closed ? "completed" : "started",
    url,
    connection,
  };
}

/** 0 none, 1 urgent, 2 high, 3 medium, 4 low: a number, or Linear's `{ value, name }`. */
function priorityOf(p: unknown): number {
  if (typeof p === "number") return p;
  if (p && typeof p === "object") {
    const v = (p as Record<string, unknown>).value;
    if (typeof v === "number") return v;
  }
  return 0;
}

function asTask(value: unknown, connection: string, done = false): Task | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  // The Task App says `identifier`; Linear's list says `id` (PRO-268).
  const identifier = [o.identifier, o.id].find(
    (v): v is string => typeof v === "string" && IDENTIFIER.test(v),
  );
  if (!identifier) return null;
  if (typeof o.title !== "string" || !o.title.trim() || isDone(o) !== done) return null;
  const status = (o.status ?? o.state) as unknown;
  const statusType =
    typeof o.statusType === "string"
      ? o.statusType
      : status && typeof status === "object"
        ? String((status as Record<string, unknown>).type ?? "")
        : "";
  // Cancelled issues are done, but they aren't something you finished.
  if (done && (o.canceledAt || o.cancelledAt || /cancel/i.test(statusType))) return null;
  const finishedRaw = o.completedAt ? parseDate(o.completedAt)?.date : null;
  const team = o.team;
  const teamName =
    typeof team === "string"
      ? team
      : team && typeof team === "object"
        ? String(
            (team as Record<string, unknown>).name ?? (team as Record<string, unknown>).key ?? "",
          )
        : "";
  const dueRaw = firstOf(o, DUE);
  const due = dueRaw == null ? null : (parseDate(dueRaw, true)?.date ?? null);
  return {
    key: `${connection}/${identifier}`,
    identifier,
    title: o.title.trim(),
    due: due ? startOfDay(due) : null,
    // The team's name, or failing that the prefix of its identifier (FIE-7 is in FIE).
    description: typeof o.description === "string" ? o.description : "",
    scope: teamName.trim() || identifier.split("-")[0]!,
    completedAt: finishedRaw ?? null,
    priority: priorityOf(o.priority),
    statusType,
    // Linear sends its address only when asked; this one reaches the issue from the identifier.
    url:
      typeof o.url === "string" && o.url
        ? o.url
        : isLinear(connection)
          ? `https://linear.app/issue/${identifier}`
          : "",
    connection,
  };
}

/** The open issues in one connector's answer. */
export function tasksIn(result: unknown, connection: string, done = false): Task[] {
  const out: Task[] = [];
  const seen = new Set<string>();
  const github = isGitHub(connection);
  const walk = (v: unknown, depth: number) => {
    if (depth > 5 || !v || typeof v !== "object") return;
    const t = github ? asGitHubTask(v, connection, done) : asTask(v, connection, done);
    if (t) {
      if (!seen.has(t.key)) {
        seen.add(t.key);
        out.push(t);
      }
      return;
    }
    for (const child of Object.values(v)) walk(child, depth + 1);
  };
  walk(result, 0);
  return out;
}

export type GroupName = "Overdue" | "Today" | "Upcoming" | "No date";
/** What a line in the list needs to be grouped: an issue, or an item of your own checklist. */
export interface Dated {
  due: Date | null;
  priority: number;
  title: string;
}
export interface Group<T extends Dated = Task> {
  name: GroupName;
  tasks: T[];
}

/** Most urgent first within a day; no priority last. */
const rank = (p: number) => (p === 0 ? 5 : p);

/** The tasks split into Overdue, Today, Upcoming and No date, empty groups left out. */
export function groupTasks<T extends Dated>(tasks: T[], now: Date = new Date()): Group<T>[] {
  const today = startOfDay(now).getTime();
  const groups: Record<GroupName, T[]> = { Overdue: [], Today: [], Upcoming: [], "No date": [] };
  for (const t of tasks) {
    if (!t.due) groups["No date"].push(t);
    else if (t.due.getTime() < today) groups.Overdue.push(t);
    else if (t.due.getTime() === today) groups.Today.push(t);
    else groups.Upcoming.push(t);
  }
  const order = (a: T, b: T) =>
    (a.due?.getTime() ?? 0) - (b.due?.getTime() ?? 0) ||
    rank(a.priority) - rank(b.priority) ||
    a.title.localeCompare(b.title);
  return (["Overdue", "Today", "Upcoming", "No date"] as GroupName[])
    .map((name) => ({ name, tasks: groups[name].sort(order) }))
    .filter((g) => g.tasks.length > 0);
}

const usable = (t: WidgetTool, tool: string) => t.tool === tool && t.granted && t.available;

/** The connectors to read issues from. */
export function readers(tools: WidgetTool[]): WidgetTool[] {
  return tools.filter((t) => usable(t, isGitHub(t.connection) ? "search_issues" : "list_issues"));
}

/** The connectors an issue can be made in. */
export function writers(tools: WidgetTool[]): WidgetTool[] {
  return tools.filter((t) => usable(t, isLinear(t.connection) ? "save_issue" : "create_issue"));
}

export interface Loaded {
  tasks: Task[];
  /** One line per connector that couldn't be read. */
  errors: string[];
}

/** The states a Task App issue is open in (triage waits for its owner to accept it). */
const OPEN_STATES = ["unstarted", "started", "backlog"];
/** What Linear is asked to include; without `fields` it leaves out the state type and address. */
export const LINEAR_FIELDS = [
  "title",
  "status",
  "statusType",
  "priority",
  "dueDate",
  "url",
  "team",
  "completedAt",
  "canceledAt",
];
/** How many pages of Linear's answer are read: 5 pages of 100. */
const MAX_PAGES = 5;

/** The cursor for the next page of an answer, if it says there is one. */
function nextCursor(result: unknown): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const o = result as Record<string, unknown>;
  return o.hasNextPage === true && typeof o.cursor === "string" ? o.cursor : undefined;
}

/** The open issues assigned to you in one connector. */
async function readOne(t: WidgetTool): Promise<Task[]> {
  const out: Task[] = [];
  if (isGitHub(t.connection)) {
    const result = await callTool(t.connection, "search_issues", {
      query: "is:issue is:open assignee:@me archived:false",
      perPage: 100,
    });
    out.push(...tasksIn(result, t.connection));
  } else if (isLinear(t.connection)) {
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await callTool(t.connection, "list_issues", {
        assignee: "me",
        fields: LINEAR_FIELDS,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      });
      out.push(...tasksIn(result, t.connection));
      cursor = nextCursor(result);
      if (!cursor) break;
    }
  } else {
    // One state at a time, so finished issues can't use up the list's limit.
    for (const stateType of OPEN_STATES) {
      const result = await callTool(t.connection, "list_issues", {
        assignee: "me",
        stateType,
        limit: 200,
      });
      out.push(...tasksIn(result, t.connection));
    }
  }
  return out;
}

/** Splits an error line ("Task App: The MCP server failed: …") into the connector and what went wrong. */
export function splitError(line: string): { connection: string; message: string } {
  const at = line.indexOf(": ");
  return at < 0
    ? { connection: "", message: line }
    : { connection: line.slice(0, at), message: line.slice(at + 2) };
}

/** Whether an error says the connector needs you to sign in again. */
export function needsSignIn(message: string): boolean {
  return /auth required|authorization required|refresh token was rejected|invalid_grant|unauthori[sz]ed|\b401\b|sign in again|not signed in|token (has )?expired/i.test(
    message,
  );
}

/**
 * Whether an error says nothing answered. A token refresh that got no answer ("Request failed") is
 * this, not a sign-in problem: the saved sign-in may well still be good.
 */
export function isUnreachable(message: string): boolean {
  return /request failed|error sending request|transport|couldn't reach|didn't answer|isn't connected|connection (refused|reset|closed)|timed? ?out|network|offline|dns error/i.test(
    message,
  );
}

/** A connector the Tasks view reads from, going by its name (as `floating.rs` decides it). */
const isTaskSource = (name: string) => /github|linear|task[ -]?app/i.test(name);

/**
 * Task apps that are turned on but not connected, with why. They offer no tools, so no call fails
 * and only this says they are missing.
 */
export function disconnected(servers: McpServer[]): Record<string, string> {
  const found: Record<string, string> = {};
  for (const s of servers) {
    if (!s.enabled || !isTaskSource(s.name)) continue;
    if (s.status?.needsAuth) found[s.name] = "Auth required";
    else if (s.status?.state === "failed") found[s.name] = s.status.error ?? "Couldn't reach it";
  }
  return found;
}

/** What one card about a connector that isn't working says. */
export interface Trouble {
  connection: string;
  kind: "sign-in" | "unreachable" | "other";
  title: string;
  hint: string;
  /** The errors as they came, for when the hint isn't enough. */
  details: string[];
}

/**
 * One card per connector, however many calls failed. `errors` are `loadTasks` lines; `sync` are the
 * checklist sync's problems, all with the connector `syncedWith`. `waiting` are connectors the
 * checklist can't sync with for now.
 */
export function troubles(
  errors: string[],
  sync: string[],
  syncedWith: string,
  waiting: string[] = [],
): Trouble[] {
  const found = new Map<string, { details: string[]; synced: boolean }>();
  const add = (connection: string, detail: string, synced: boolean) => {
    const at = found.get(connection) ?? { details: [], synced: false };
    if (!at.details.includes(detail)) at.details.push(detail);
    at.synced ||= synced;
    found.set(connection, at);
  };
  for (const line of errors) {
    const { connection, message } = splitError(line);
    add(connection, message, false);
  }
  for (const line of sync) add(syncedWith, line, true);

  return [...found].map(([connection, { details, synced }]) => {
    const name = connection || "A task app";
    const kept =
      synced || waiting.includes(connection)
        ? " Your checklist changes are saved here and will sync later."
        : "";
    const card = { connection, details };
    if (details.some(needsSignIn))
      return {
        ...card,
        kind: "sign-in",
        title: `${name} needs you to sign in again`,
        hint: `Sign in to see its tasks.${kept}`,
      };
    if (details.some(isUnreachable))
      return {
        ...card,
        kind: "unreachable",
        title: `Can't reach ${name}`,
        hint: `Check your internet connection, then try again.${kept}`,
      };
    return {
      ...card,
      kind: "other",
      title: `${name} isn't working`,
      hint: `Try again. If it keeps failing, see Details.${kept}`,
    };
  });
}

export async function loadTasks(tools: WidgetTool[]): Promise<Loaded> {
  const errors: string[] = [];
  const found = await mapLimit(readers(tools), MAX_AT_ONCE, async (t) => {
    try {
      return await readOne(t);
    } catch (e) {
      errors.push(`${t.connection}: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
  });
  const byKey = new Map<string, Task>();
  for (const t of found.flat()) byKey.set(t.key, t);
  return { tasks: [...byKey.values()], errors };
}

/** How many days back "recently completed" looks. */
export const COMPLETED_DAYS = 7;

/** The issues assigned to you that were finished in the last week, newest first. */
export async function loadCompleted(tools: WidgetTool[], now: Date = new Date()): Promise<Task[]> {
  const since = now.getTime() - COMPLETED_DAYS * 86_400_000;
  const found = await mapLimit(readers(tools), MAX_AT_ONCE, async (t) => {
    try {
      const result = isGitHub(t.connection)
        ? await callTool(t.connection, "search_issues", {
            query: `is:issue is:closed assignee:@me closed:>=${ymd(new Date(since))}`,
            perPage: 50,
          })
        : await callTool(
            t.connection,
            "list_issues",
            isLinear(t.connection)
              ? {
                  assignee: "me",
                  fields: LINEAR_FIELDS,
                  completedAt: `-P${COMPLETED_DAYS}D`,
                  limit: 50,
                }
              : { assignee: "me", stateType: "completed", limit: 50 },
          );
      return tasksIn(result, t.connection, true);
    } catch {
      // Only a nicety: a connector that can't say is left out, with no error shown.
      return [];
    }
  });
  return (
    found
      .flat()
      // Linear and GitHub are asked only for the last week. For the others, an issue that doesn't
      // say when it was finished could be any age, so it is left out.
      .filter((t) =>
        t.completedAt
          ? t.completedAt.getTime() >= since
          : isLinear(t.connection) || isGitHub(t.connection),
      )
      .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
  );
}

/**
 * Makes an issue assigned to you, due today if `dueToday`. Returns the issue the connector says it
 * made, or null if its answer doesn't name one.
 */
export async function addTask(
  connection: string,
  title: string,
  dueToday: boolean,
): Promise<Task | null> {
  const dueDate = ymd(startOfDay(new Date()));
  if (isLinear(connection)) {
    // Linear makes an issue in a team; use your first one.
    const teams = await callTool(connection, "list_teams", {});
    const first = findTeam(teams);
    if (!first) throw new Error("Couldn't find a Linear team to add this to.");
    const made = await callTool(connection, "save_issue", {
      title,
      team: first,
      assignee: "me",
      ...(dueToday ? { dueDate } : {}),
    });
    return tasksIn(made, connection)[0] ?? null;
  }
  const made = await callTool(connection, "create_issue", {
    title,
    assignee: "me",
    ...(dueToday ? { dueDate } : {}),
  });
  return tasksIn(made, connection)[0] ?? null;
}

function findTeam(result: unknown): string | null {
  let found: string | null = null;
  const walk = (v: unknown, depth: number) => {
    if (found || depth > 4 || !v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    const name = o.key ?? o.name;
    if (!Array.isArray(v) && typeof name === "string" && name) {
      found = name;
      return;
    }
    for (const c of Object.values(v)) walk(c, depth + 1);
  };
  walk(result, 0);
  return found;
}

/** Marks an issue done. */
export async function completeTask(task: Task): Promise<void> {
  if (!canFinish(task)) throw new Error(`Close it on ${task.connection}.`);
  if (isLinear(task.connection)) {
    await callTool(task.connection, "save_issue", {
      id: task.identifier,
      state: "Done",
    });
  } else {
    await callTool(task.connection, "update_issue", {
      ref: task.identifier,
      state: "Done",
    });
  }
}

/**
 * A Linear issue's full description. The list leaves it out (it can be long), so it is asked for
 * when the issue is opened. Null when Linear doesn't give it, which keeps the notes from being
 * saved over what it holds.
 */
export async function loadDescription(task: Task): Promise<string | null> {
  if (!isLinear(task.connection)) return task.description;
  try {
    const result = await callTool(task.connection, "list_issues", {
      query: task.identifier,
      fields: ["title", "description"],
      limit: 10,
    });
    const found = tasksIn(result, task.connection).find((t) => t.identifier === task.identifier);
    return found ? found.description : null;
  } catch {
    return null;
  }
}

/** What can be changed on an issue from its detail page. */
export interface TaskChanges {
  title?: string;
  description?: string;
  /** A day, or null to clear it. */
  due?: Date | null;
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority?: number;
}

/**
 * Saves changes to an issue in its own app: only the fields given are sent. Linear's `save_issue`
 * and the Task App's `update_issue` take these by name; an app that doesn't know one refuses it.
 */
export async function saveTask(task: Task, changes: TaskChanges): Promise<void> {
  if (isGitHub(task.connection))
    throw new Error(`${task.connection} issues can't be changed here.`);
  const fields: Record<string, unknown> = {};
  if (changes.title !== undefined) fields.title = changes.title;
  if (changes.description !== undefined) fields.description = changes.description;
  if (changes.priority !== undefined) fields.priority = changes.priority;
  if (changes.due !== undefined) fields.dueDate = changes.due ? ymd(startOfDay(changes.due)) : null;
  if (Object.keys(fields).length === 0) return;
  if (isLinear(task.connection)) {
    await callTool(task.connection, "save_issue", { id: task.identifier, ...fields });
  } else {
    await callTool(task.connection, "update_issue", { ref: task.identifier, ...fields });
  }
}

/** Sets a task's due day in its own app, or clears it when `day` is null. */
export async function setDue(task: Task, day: Date | null): Promise<void> {
  if (!canSetDue(task)) throw new Error(`${task.connection} issues have no due date.`);
  await saveTask(task, { due: day });
}

/** Whether a task's due day is before today. */
export const isOverdue = (t: Task, now: Date = new Date()) =>
  !!t.due && t.due.getTime() < startOfDay(now).getTime();
