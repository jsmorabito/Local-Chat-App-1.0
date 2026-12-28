// A task app's projects (the Task App, or Linear) for the Projects page, read through the
// connector with `list_projects`. Nothing here writes to the task app. The shape of the reply
// isn't fixed across task apps, so it is read loosely: a list, or an object holding one, with
// the status as a word or as `{ name, type }`.
import { MAX_AT_ONCE, callTool, mapLimit, sourcesOf } from "./connectorData";

export type ProjectStatus = "planned" | "started" | "paused" | "completed" | "canceled";

/** The board's columns, in order. */
export const STATUSES: { id: ProjectStatus; label: string }[] = [
  { id: "planned", label: "Planned" },
  { id: "started", label: "In progress" },
  { id: "paused", label: "Paused" },
  { id: "completed", label: "Completed" },
  { id: "canceled", label: "Canceled" },
];

export interface TaskProject {
  /** The task app's id (a UUID in the Task App). */
  id: string;
  name: string;
  status: ProjectStatus;
  /** One line on what the project is for. */
  goal?: string;
  /** As the task app gave it: a date, or a month or quarter. */
  targetDate?: string;
  /** 0 to 100, only when the task app reports one. */
  progress?: number;
  url?: string;
  updatedAt?: string;
  /** The connector it came from, set when the projects are loaded. */
  connection?: string;
}

/** A status word from a task app or from a vault note's `status:`, as one of ours. */
export function statusOf(raw: unknown): ProjectStatus | undefined {
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    return statusOf(o.type) ?? statusOf(o.name);
  }
  if (typeof raw !== "string") return undefined;
  const w = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  switch (w) {
    case "backlog":
    case "planned":
    case "planning":
    case "todo":
      return "planned";
    case "started":
    case "inprogress":
    case "active":
    case "doing":
    case "piloting":
      return "started";
    case "paused":
    case "onhold":
    case "blocked":
      return "paused";
    case "completed":
    case "complete":
    case "done":
    case "shipped":
      return "completed";
    case "canceled":
    case "cancelled":
    case "archived":
    case "abandoned":
      return "canceled";
    default:
      return undefined;
  }
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

/** How a task app writes progress: 0 to 1, or 0 to 100. Told apart over the whole reply. */
type Scale = "fraction" | "percent";

/**
 * A reply's progress scale. Any value over 1 means percents; a value between 0 and 1 means
 * fractions. A reply with only 0s and 1s is read as fractions, since 1 is far more likely to be
 * "done" than "1%".
 */
function scaleOf(items: unknown[]): Scale {
  const values = items.flatMap((v) => {
    const p = v && typeof v === "object" ? (v as Record<string, unknown>).progress : undefined;
    return typeof p === "number" && Number.isFinite(p) ? [p] : [];
  });
  return values.some((p) => p > 1) ? "percent" : "fraction";
}

function percent(v: unknown, scale: Scale): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return undefined;
  return Math.round(Math.min(scale === "fraction" ? v * 100 : v, 100));
}

function one(v: unknown, scale: Scale): TaskProject | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = str(o.id);
  const name = str(o.name) ?? str(o.title);
  if (!id || !name) return null;
  const goal = str(o.goal) ?? str(o.summary);
  const targetDate = str(o.targetDate) ?? str(o.target_date) ?? str(o.dueDate);
  const progress = percent(o.progress, scale);
  const url = str(o.url);
  const updatedAt = str(o.updatedAt) ?? str(o.updated_at);
  return {
    id,
    name,
    status: statusOf(o.status) ?? statusOf(o.state) ?? "planned",
    ...(goal ? { goal } : {}),
    ...(targetDate ? { targetDate } : {}),
    ...(progress !== undefined ? { progress } : {}),
    ...(url ? { url } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

/** The projects in a `list_projects` reply: a list, or an object with one under a known key. */
export function parseTaskProjects(result: unknown): TaskProject[] {
  let list: unknown = result;
  if (list && typeof list === "object" && !Array.isArray(list)) {
    const o = list as Record<string, unknown>;
    list = o.projects ?? o.items ?? o.nodes ?? o.data ?? o.result;
  }
  if (!Array.isArray(list)) return [];
  const scale = scaleOf(list);
  return list.map((v) => one(v, scale)).filter((p): p is TaskProject => p !== null);
}

/** A target date for a card: a day as "Oct 12, 2026"; a month, quarter or other token as given. */
export function showTargetDate(text: string | undefined): string | undefined {
  if (!text) return undefined;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const d = new Date(`${text.slice(0, 10)}T12:00:00`);
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }
  return text;
}

export interface TaskProjects {
  /** The connected task apps' names, for text ("Task App, Linear"); null when none is connected. */
  connection: string | null;
  connections: string[];
  /** Every project from every task app that answered, each tagged with its connector. */
  projects: TaskProject[];
  /** Why a task app couldn't be read, when another may still have answered. */
  error?: string;
}

const NONE: TaskProjects = { connection: null, connections: [], projects: [] };

/** The projects of every connected task app that offers `list_projects`. */
export async function loadTaskProjects(): Promise<TaskProjects> {
  let sources;
  try {
    sources = await sourcesOf();
  } catch {
    return NONE;
  }
  const names = [
    ...new Set(
      sources.filter((s) => s.tool === "list_projects" && s.available).map((s) => s.connection),
    ),
  ];
  if (names.length === 0) return NONE;
  const projects: TaskProject[] = [];
  const errors: string[] = [];
  const results = await mapLimit(names, MAX_AT_ONCE, async (connection) => {
    try {
      const result = await callTool(connection, "list_projects", {});
      return { connection, found: parseTaskProjects(result) };
    } catch (e) {
      errors.push(`${connection}: ${e instanceof Error ? e.message : String(e)}`);
      return { connection, found: [] as TaskProject[] };
    }
  });
  for (const r of results)
    for (const p of r.found) projects.push({ ...p, connection: r.connection });
  return {
    connection: names.join(", "),
    connections: names,
    projects,
    ...(errors.length > 0 ? { error: errors.join("; ") } : {}),
  };
}

export interface TaskTeam {
  id: string;
  /** With its parents' names, as in "Software / Interfacer". */
  name: string;
  /** The connector it came from. */
  connection: string;
}

/** The teams in a `list_teams` reply, sub-teams named after their parents. */
export function parseTaskTeams(result: unknown, connection: string): TaskTeam[] {
  let list: unknown = result;
  if (list && typeof list === "object" && !Array.isArray(list)) {
    const o = list as Record<string, unknown>;
    list = o.teams ?? o.items ?? o.nodes ?? o.data ?? o.result;
  }
  if (!Array.isArray(list)) return [];
  const byId = new Map<string, { name: string; parent: string | undefined }>();
  for (const v of list) {
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const id = str(o.id);
    const name = str(o.name) ?? str(o.key);
    if (id && name) byId.set(id, { name, parent: str(o.parentId) });
  }
  return [...byId].map(([id, team]) => {
    const names = [team.name];
    const seen = new Set([id]);
    for (let up = team.parent; up && byId.has(up) && !seen.has(up); up = byId.get(up)!.parent) {
      seen.add(up);
      names.unshift(byId.get(up)!.name);
    }
    return { id, name: names.join(" / "), connection };
  });
}

export interface TaskTeams {
  teams: TaskTeam[];
  /** Why a task app's teams couldn't be read. */
  error?: string;
}

/** How many pages of a connector's teams are read. */
const TEAM_PAGES = 5;

/** One connector's teams, following its pages (Linear has them; the Task App answers at once). */
async function teamsOf(connection: string): Promise<TaskTeam[]> {
  const list: unknown[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < TEAM_PAGES; page++) {
    const result = await callTool(connection, "list_teams", cursor ? { cursor } : {});
    const o = (result ?? {}) as Record<string, unknown>;
    const found = Array.isArray(result) ? result : (o.teams ?? o.items ?? o.nodes ?? o.data);
    if (Array.isArray(found)) list.push(...found);
    cursor = o.hasNextPage === true && typeof o.cursor === "string" ? o.cursor : undefined;
    if (!cursor) break;
  }
  // Named all together, so a sub-team finds a parent that came on another page.
  return parseTaskTeams(list, connection);
}

/** The teams of every connected task app that offers `list_teams`. */
export async function loadTaskTeams(): Promise<TaskTeams> {
  let sources;
  try {
    sources = await sourcesOf();
  } catch {
    return { teams: [] };
  }
  const names = [
    ...new Set(
      sources.filter((s) => s.tool === "list_teams" && s.available).map((s) => s.connection),
    ),
  ];
  const errors: string[] = [];
  const found = await mapLimit(names, MAX_AT_ONCE, async (connection) => {
    try {
      return await teamsOf(connection);
    } catch (e) {
      errors.push(`${connection}: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
  });
  return { teams: found.flat(), ...(errors.length > 0 ? { error: errors.join("; ") } : {}) };
}

/** A vault project's own `status:` line (a note used as a project often has one). */
export function vaultStatus(text: string): ProjectStatus | undefined {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  const m = front ? /^status:\s*["']?([^"'\r\n#]+)/m.exec(front) : null;
  return m ? statusOf(m[1]) : undefined;
}
