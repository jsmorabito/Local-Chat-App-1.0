// Your open issues for the floating window's Tasks view: reading them from the task connectors,
// grouping them by day, and making or finishing one. It goes through the `tasks` widget's
// connectors (lib/connectorData.ts). The Task App's tools follow its own tool descriptions;
// Linear's follow its documentation. Neither has been run against a real account.
import type { WidgetTool } from "./backend";
import { DUE, firstOf, isDone, parseDate, startOfDay, ymd } from "./agenda";
import { callTool } from "./connectorData";

export const TASKS_WIDGET = "tasks";

export interface Task {
  /** Unique across connectors. */
  key: string;
  identifier: string;
  title: string;
  due: Date | null;
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority: number;
  statusType: string;
  url: string;
  connection: string;
}

const IDENTIFIER = /^[A-Z][A-Z0-9]*-\d+$/;
export const isLinear = (connection: string) => /linear/i.test(connection);

function asTask(value: unknown, connection: string): Task | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  if (typeof o.identifier !== "string" || !IDENTIFIER.test(o.identifier)) return null;
  if (typeof o.title !== "string" || !o.title.trim() || isDone(o)) return null;
  const status = (o.status ?? o.state) as unknown;
  const statusType =
    typeof o.statusType === "string"
      ? o.statusType
      : status && typeof status === "object"
        ? String((status as Record<string, unknown>).type ?? "")
        : "";
  const dueRaw = firstOf(o, DUE);
  const due = dueRaw == null ? null : (parseDate(dueRaw, true)?.date ?? null);
  return {
    key: `${connection}/${o.identifier}`,
    identifier: o.identifier,
    title: o.title.trim(),
    due: due ? startOfDay(due) : null,
    priority: typeof o.priority === "number" ? o.priority : 0,
    statusType,
    url: typeof o.url === "string" ? o.url : "",
    connection,
  };
}

/** The open issues in one connector's answer. */
export function tasksIn(result: unknown, connection: string): Task[] {
  const out: Task[] = [];
  const seen = new Set<string>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 5 || !v || typeof v !== "object") return;
    const t = asTask(v, connection);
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
export interface Group {
  name: GroupName;
  tasks: Task[];
}

/** Most urgent first within a day; no priority last. */
const rank = (p: number) => (p === 0 ? 5 : p);

/** The tasks split into Overdue, Today, Upcoming and No date, empty groups left out. */
export function groupTasks(tasks: Task[], now: Date = new Date()): Group[] {
  const today = startOfDay(now).getTime();
  const groups: Record<GroupName, Task[]> = { Overdue: [], Today: [], Upcoming: [], "No date": [] };
  for (const t of tasks) {
    if (!t.due) groups["No date"].push(t);
    else if (t.due.getTime() < today) groups.Overdue.push(t);
    else if (t.due.getTime() === today) groups.Today.push(t);
    else groups.Upcoming.push(t);
  }
  const order = (a: Task, b: Task) =>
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
  return tools.filter((t) => usable(t, "list_issues"));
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

export async function loadTasks(tools: WidgetTool[]): Promise<Loaded> {
  const tasks: Task[] = [];
  const errors: string[] = [];
  await Promise.all(
    readers(tools).map(async (t) => {
      try {
        const args = isLinear(t.connection)
          ? { assignee: "me", limit: 100 }
          : { assignee: "me", limit: 200 };
        tasks.push(
          ...tasksIn(await callTool(TASKS_WIDGET, t.connection, "list_issues", args), t.connection),
        );
      } catch (e) {
        errors.push(`${t.connection}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
  );
  return { tasks, errors };
}

/** Makes an issue assigned to you, due today if `dueToday`. */
export async function addTask(connection: string, title: string, dueToday: boolean): Promise<void> {
  const dueDate = ymd(startOfDay(new Date()));
  if (isLinear(connection)) {
    // Linear makes an issue in a team; use your first one.
    const teams = await callTool(TASKS_WIDGET, connection, "list_teams", {});
    const first = findTeam(teams);
    if (!first) throw new Error("Couldn't find a Linear team to add this to.");
    await callTool(TASKS_WIDGET, connection, "save_issue", {
      title,
      team: first,
      assignee: "me",
      ...(dueToday ? { dueDate } : {}),
    });
  } else {
    await callTool(TASKS_WIDGET, connection, "create_issue", {
      title,
      assignee: "me",
      ...(dueToday ? { dueDate } : {}),
    });
  }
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
  if (isLinear(task.connection)) {
    await callTool(TASKS_WIDGET, task.connection, "save_issue", {
      id: task.identifier,
      state: "Done",
    });
  } else {
    await callTool(TASKS_WIDGET, task.connection, "update_issue", {
      ref: task.identifier,
      state: "Done",
    });
  }
}

/** Whether a task's due day is before today. */
export const isOverdue = (t: Task, now: Date = new Date()) =>
  !!t.due && t.due.getTime() < startOfDay(now).getTime();
