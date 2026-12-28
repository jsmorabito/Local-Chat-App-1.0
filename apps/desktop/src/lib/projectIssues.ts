// The open issues on a project's page: those of its linked task app team and project, GitHub
// repository and Linear workspace. Read through the connectors with `list_issues` (GitHub:
// `search_issues`); nothing here writes to them.
import { MAX_AT_ONCE, callTool, mapLimit, sourcesOf } from "./connectorData";
import { LINEAR_FIELDS, isLinear, tasksIn, type Task } from "./taskList";

export type IssueState = "started" | "unstarted" | "backlog" | "open";

/** The groups, in the order they show. */
export const ISSUE_STATES: { id: IssueState; label: string }[] = [
  { id: "started", label: "In progress" },
  { id: "unstarted", label: "Todo" },
  { id: "backlog", label: "Backlog" },
  // GitHub only says open or closed.
  { id: "open", label: "Open on GitHub" },
];
const WORKFLOW: IssueState[] = ["started", "unstarted", "backlog"];

export type Issue = Task & { state: IssueState };

export interface IssueLink {
  kind: "team" | "project" | "repo" | "workspace";
  /** For a repository, `owner/name`. A workspace is its whole connector. */
  id: string;
  connection: string;
}

/** How many pages of Linear's answer are read for one state of one link. */
const MAX_PAGES = 3;

/** `owner/name` from what you typed: that, or the repository's address. Null if it is neither. */
export function repoName(text: string): string | null {
  const m =
    /^(?:(?:https?:\/\/|git@)?(?:www\.)?github\.com[/:])?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(
      text.trim(),
    );
  return m ? `${m[1]}/${m[2]}` : null;
}

export interface IssueSources {
  /** Connectors that can search GitHub issues. */
  github: string[];
  /** Connectors that can list Linear issues, one for each workspace you connected. */
  linear: string[];
}

export async function loadIssueSources(): Promise<IssueSources> {
  const sources = await sourcesOf().catch(() => []);
  const offering = (tool: string) =>
    sources.filter((s) => s.tool === tool && s.available).map((s) => s.connection);
  return { github: offering("search_issues"), linear: offering("list_issues").filter(isLinear) };
}

/** What one link gave, and whether there were more than were read. */
interface Read {
  issues: Issue[];
  more: boolean;
}

async function github(link: IssueLink): Promise<Read> {
  // Only a plain name goes into the search, so a hand-edited note can't widen it.
  const repo = repoName(link.id);
  if (!repo) throw new Error(`"${link.id}" isn't a repository name.`);
  const result = await callTool(link.connection, "search_issues", {
    query: `repo:${repo} is:issue is:open`,
    perPage: 100,
  });
  const issues = tasksIn(result, link.connection).map((t): Issue => ({ ...t, state: "open" }));
  const total = (result as { total_count?: unknown } | null)?.total_count;
  return { issues, more: typeof total === "number" ? total > issues.length : issues.length >= 100 };
}

/** One state at a time, so finished issues can't use up the pages read. */
async function linear(link: IssueLink): Promise<Read> {
  const issues: Issue[] = [];
  let more = false;
  for (const state of WORKFLOW) {
    const read = await linearState(link, state);
    issues.push(...read.issues);
    more ||= read.more;
  }
  return { issues, more };
}

async function linearState(link: IssueLink, wanted: IssueState): Promise<Read> {
  const out: Issue[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await callTool(link.connection, "list_issues", {
      ...(link.kind === "workspace" ? {} : { [link.kind]: link.id }),
      state: wanted,
      fields: LINEAR_FIELDS,
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    for (const t of tasksIn(result, link.connection)) {
      // Triage and canceled issues aren't open work.
      if (/cancel|triage|complete/i.test(t.statusType)) continue;
      const state = WORKFLOW.find((s) => s === t.statusType) ?? wanted;
      out.push({ ...t, state });
    }
    const o = (result ?? {}) as { hasNextPage?: unknown; cursor?: unknown };
    cursor = o.hasNextPage === true && typeof o.cursor === "string" ? o.cursor : undefined;
    if (!cursor) break;
  }
  return { issues: out, more: !!cursor };
}

/** The Task App is asked one state at a time: its list doesn't say what type a status is. */
async function taskApp(link: IssueLink): Promise<Read> {
  const out: Issue[] = [];
  let more = false;
  for (const state of WORKFLOW) {
    const result = await callTool(link.connection, "list_issues", {
      [link.kind === "team" ? "teamId" : "projectId"]: link.id,
      stateType: state,
      limit: 200,
    });
    const found = tasksIn(result, link.connection).map((t): Issue => ({ ...t, state }));
    out.push(...found);
    // Its list has no next page, so a full one may not be all of them.
    more ||= found.length >= 200;
  }
  return { issues: out, more };
}

export async function loadProjectIssues(
  links: IssueLink[],
): Promise<{ issues: Issue[]; errors: string[]; cut: string[] }> {
  const errors: string[] = [];
  /** The connectors whose lists were too long to read in full. */
  const cut: string[] = [];
  const found = await mapLimit(links, MAX_AT_ONCE, async (link) => {
    try {
      const read = await (link.kind === "repo"
        ? github(link)
        : isLinear(link.connection)
          ? linear(link)
          : taskApp(link));
      if (read.more) cut.push(link.connection);
      return read.issues;
    } catch (e) {
      errors.push(`${link.connection}: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
  });
  // An issue in both the team and the project shows once.
  const byKey = new Map(found.flat().map((i) => [i.key, i]));
  // Two links on one connector can fail or be cut the same way: say it once.
  return { issues: [...byKey.values()], errors: [...new Set(errors)], cut: [...new Set(cut)] };
}
