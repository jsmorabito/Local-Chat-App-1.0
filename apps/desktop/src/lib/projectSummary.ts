// What the Project widget shows about one project: the issues linked to it (the next one and the
// ones just finished), a way to add one, and its latest chats. It uses the same links as the
// project's page.
import type { SidebarItem } from "./chatList";
import { callTool } from "./connectorData";
import { repoName, type Issue, type IssueLink, type IssueSources } from "./projectIssues";
import { LINEAR_FIELDS, isLinear, tasksIn, type Task } from "./taskList";
import type { TaskProject, TaskTeam } from "./taskApp";
import { chatProject } from "./projectContext";
import type { LoadedProject } from "./projects";

/** The issue lists a project links to, as far as they can be read now. */
export function issueLinksFor(
  project: LoadedProject,
  found: { teams: TaskTeam[]; projects: TaskProject[]; sources: IssueSources },
): IssueLink[] {
  const links: IssueLink[] = [];
  const team = found.teams.find((t) => t.id === project.taskAppTeam);
  if (team) links.push({ kind: "team", id: team.id, connection: team.connection });
  const linked = found.projects.find((p) => p.id === project.taskAppProject);
  if (linked?.connection)
    links.push({ kind: "project", id: linked.id, connection: linked.connection });
  if (project.githubRepo && found.sources.github[0])
    links.push({ kind: "repo", id: project.githubRepo, connection: found.sources.github[0] });
  const workspace = project.linearWorkspace;
  if (workspace && found.sources.linear.includes(workspace))
    links.push({ kind: "workspace", id: workspace, connection: workspace });
  return links;
}

const STARTED_FIRST = { started: 0, open: 1, unstarted: 1, backlog: 2 };
/** 0 means no priority, which comes after low. */
const rank = (priority: number) => priority || 5;

/** The issue to pick up next: in progress before to do, then the most urgent, then due soonest. */
export function nextIssue(issues: Issue[]): Issue | undefined {
  return issues
    .slice()
    .sort(
      (a, b) =>
        STARTED_FIRST[a.state] - STARTED_FIRST[b.state] ||
        rank(a.priority) - rank(b.priority) ||
        (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity),
    )[0];
}

const DONE_DAYS = 30;

/** The issues most recently finished in a project's links, newest first. */
export async function loadDone(links: IssueLink[], count: number): Promise<Task[]> {
  const found: Task[] = [];
  // One at a time: the app allows only a few calls at once, and the open issues are being read too.
  for (const link of links) {
    try {
      let result: unknown;
      if (link.kind === "repo") {
        const repo = repoName(link.id);
        if (!repo) continue;
        result = await callTool(link.connection, "search_issues", {
          query: `repo:${repo} is:issue is:closed`,
          sort: "updated",
          perPage: 10,
        });
      } else if (isLinear(link.connection)) {
        result = await callTool(link.connection, "list_issues", {
          ...(link.kind === "workspace" ? {} : { [link.kind]: link.id }),
          state: "completed",
          completedAt: `-P${DONE_DAYS}D`,
          fields: LINEAR_FIELDS,
          limit: 50,
        });
      } else {
        result = await callTool(link.connection, "list_issues", {
          [link.kind === "team" ? "teamId" : "projectId"]: link.id,
          stateType: "completed",
          limit: 50,
        });
      }
      found.push(...tasksIn(result, link.connection, true));
    } catch {
      // The open issues say what is wrong with a connector; finished ones are only a nicety.
    }
  }
  return [...new Map(found.map((t) => [t.key, t])).values()]
    .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
    .slice(0, count);
}

/** The link a new task goes to: the task app project if there is one, else the team. */
export const taskTarget = (links: IssueLink[]): IssueLink | undefined =>
  links.find((l) => l.kind === "project") ?? links.find((l) => l.kind === "team");

/** Makes an issue for you in the linked project or team. */
export async function addProjectTask(target: IssueLink, title: string): Promise<void> {
  const place = target.kind === "project" ? "project" : "team";
  if (isLinear(target.connection)) {
    await callTool(target.connection, "save_issue", {
      title,
      assignee: "me",
      [place]: target.id,
    });
  } else {
    await callTool(target.connection, "create_issue", {
      title,
      assignee: "me",
      [`${place}Id`]: target.id,
    });
  }
}

/** A project's chats, latest first. */
export function chatsOf(
  project: LoadedProject,
  chats: SidebarItem[],
  projects: LoadedProject[],
): SidebarItem[] {
  return chats
    .filter((c) => {
      const owner = chatProject(
        {
          ...(c.projectId ? { projectId: c.projectId } : {}),
          ...(c.projectName ? { project: c.projectName } : {}),
        },
        c.libraryId,
        c.path,
        projects,
      );
      return owner?.libraryId === project.libraryId && owner.folder === project.folder;
    })
    .sort((a, b) => b.updated - a.updated);
}
