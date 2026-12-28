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

async function github(link: IssueLink): Promise<Issue[]> {
  // Only a plain name goes into the search, so a hand-edited note can't widen it.
  const repo = repoName(link.id);
  if (!repo) throw new Error(`"${link.id}" isn't a repository name.`);
  const result = await callTool(link.connection, "search_issues", {
    query: `repo:${repo} is:issue is:open`,
    perPage: 100,
  });
  return tasksIn(result, link.connection).map((t) => ({ ...t, state: "open" }));
}

/** One state at a time, so finished issues can't use up the pages read. */
async function linear(link: IssueLink): Promise<Issue[]> {
  const out: Issue[] = [];
  for (const state of WORKFLOW) out.push(...(await linearState(link, state)));
  return out;
}

async function linearState(link: IssueLink, wanted: IssueState): Promise<Issue[]> {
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
  return out;
}

/** The Task App is asked one state at a time: its list doesn't say what type a status is. */
async function taskApp(link: IssueLink): Promise<Issue[]> {
  const out: Issue[] = [];
  for (const state of WORKFLOW) {
    const result = await callTool(link.connection, "list_issues", {
      [link.kind === "team" ? "teamId" : "projectId"]: link.id,
      stateType: state,
      limit: 200,
    });
    out.push(...tasksIn(result, link.connection).map((t) => ({ ...t, state })));
  }
  return out;
}

export async function loadProjectIssues(
  links: IssueLink[],
): Promise<{ issues: Issue[]; errors: string[] }> {
  const errors: string[] = [];
  const found = await mapLimit(links, MAX_AT_ONCE, async (link) => {
    try {
      if (link.kind === "repo") return await github(link);
      return await (isLinear(link.connection) ? linear(link) : taskApp(link));
    } catch (e) {
      errors.push(`${link.connection}: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
  });
  // An issue in both the team and the project shows once.
  const byKey = new Map(found.flat().map((i) => [i.key, i]));
  return { issues: [...byKey.values()], errors };
}
