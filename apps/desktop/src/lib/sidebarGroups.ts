// The sidebar grouped by project (task 8.3), and the projects offered in the search filter.
import type { CodeChatMark, CodeChatSummary } from "./backend";
import type { SidebarItem } from "./chatList";
import { chatProject } from "./projectContext";
import type { LoadedProject } from "./projects";
import type { ProjectOption } from "./searchView";
import { DEFAULT_VIEW, type SidebarView } from "./sidebarView";

export interface ProjectGroup {
  project: LoadedProject;
  key: string;
  items: SidebarItem[];
}

const keyOf = (p: LoadedProject) => `${p.libraryId}/${p.folder}`;

export function projectOf(item: SidebarItem, projects: LoadedProject[]): LoadedProject | undefined {
  return chatProject(
    {
      ...(item.projectId ? { projectId: item.projectId } : {}),
      ...(item.projectName ? { project: item.projectName } : {}),
    },
    item.libraryId,
    item.path,
    projects,
  );
}

/**
 * Chats under their projects (projects with the newest chat first), and the chats in no
 * project, in their usual order. Items keep the order they came in within each group.
 */
export function groupByProject(
  items: SidebarItem[],
  projects: LoadedProject[],
): { groups: ProjectGroup[]; rest: SidebarItem[] } {
  const groups = new Map<string, ProjectGroup>();
  const rest: SidebarItem[] = [];
  for (const item of items) {
    const p = projectOf(item, projects);
    if (!p) {
      rest.push(item);
      continue;
    }
    const key = keyOf(p);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { project: p, key, items: [] }));
    g.items.push(item);
  }
  const newest = (g: ProjectGroup) => Math.max(...g.items.map((i) => i.updated));
  return { groups: [...groups.values()].sort((a, b) => newest(b) - newest(a)), rest };
}

/** A line in the sidebar's chat list: one of your chats or a code chat. */
export type SidebarRow = { key: string; at: number } & (
  { chat: SidebarItem; code: null } | { chat: null; code: CodeChatSummary }
);

const chatRow = (chat: SidebarItem): SidebarRow => ({
  key: chat.key,
  at: chat.updated,
  chat,
  code: null,
});
const codeRow = (code: CodeChatSummary): SidebarRow => ({
  key: `code:${code.id}`,
  at: Date.parse(code.updated ?? "") || 0,
  chat: null,
  code,
});
/** The folder a session ran in. A worktree Claude Code made counts as its repository. */
export const repoOf = (folder: string) => folder.split("/.claude/worktrees/")[0]!;

/** Where a folder's link to a project is kept among the marks. */
export const FOLDER_MARK = "folder:";

/** Your home folder, or a folder holding home folders. Nearly everything you do is inside one. */
const HOLDS_EVERYTHING = /^\/(Users|home)(\/[^/]+)?$/;

/**
 * The project id a folder gives its sessions: its own link, or the nearest one above it. A link on
 * your home folder counts for chats run right in it only, not for every folder inside.
 */
export function folderProject(
  folder: string,
  marks: Record<string, CodeChatMark>,
): string | undefined {
  const own = repoOf(folder);
  let path = own;
  while (path) {
    const counts = path === own || !HOLDS_EVERYTHING.test(path);
    const id = counts ? marks[FOLDER_MARK + path]?.project : undefined;
    if (id) return id;
    path = path.slice(0, path.lastIndexOf("/"));
  }
  return undefined;
}

/** The project a code chat is in: the one you gave it, or the one its folder is linked to. */
export const codeProjectId = (
  session: CodeChatSummary,
  marks: Record<string, CodeChatMark>,
): string | undefined => marks[session.id]?.project ?? folderProject(session.folder, marks);

const titleOf = (r: SidebarRow) => (r.chat ?? r.code).title;
const DAY = 24 * 60 * 60 * 1000;

/** The headings for grouping by date, with how many days back from today each one reaches. */
const DATES = [
  ["Today", 0],
  ["Yesterday", 1],
  ["Past 7 days", 7],
  ["Past 30 days", 30],
  ["Older", Infinity],
] as const;

function byDate(rows: SidebarRow[], now: number) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const groups = DATES.map(([name]) => ({ name, rows: [] as SidebarRow[] }));
  for (const row of rows) {
    // Whole days before today; rounding covers days the clocks change.
    const ago = Math.max(0, Math.round((today - new Date(row.at).setHours(0, 0, 0, 0)) / DAY));
    groups[DATES.findIndex(([, days]) => ago <= days)]!.rows.push(row);
  }
  return groups.filter((g) => g.rows.length > 0);
}

/**
 * The sidebar's chats with code chats among them, grouped, sorted and filtered as `view` says.
 * Pinned ones always come first. Grouped by project: each project has its chats and the code
 * chats you added to it, other code chats are grouped by the folder they ran in, and your other
 * chats follow. There can be hundreds of code chats, so only the latest `shown` of those you
 * haven't pinned or added to a project are listed.
 */
export function sidebarRows(
  pinnedChats: SidebarItem[],
  otherChats: SidebarItem[],
  sessions: CodeChatSummary[],
  marks: Record<string, CodeChatMark>,
  projects: LoadedProject[],
  shown: number,
  view: SidebarView = DEFAULT_VIEW,
  now = Date.now(),
) {
  const order = (a: SidebarRow, b: SidebarRow) =>
    view.sort === "name" ? titleOf(a).localeCompare(titleOf(b)) : b.at - a.at;
  const after = view.since === "all" ? -Infinity : now - Number(view.since) * DAY;
  const chats = view.show === "code" ? [] : otherChats.filter((c) => c.updated >= after);
  const pinned = view.show === "code" ? [] : pinnedChats.map(chatRow);
  const grouping = view.group === "project";

  const { groups, rest } = grouping ? groupByProject(chats, projects) : { groups: [], rest: chats };
  const inProject = new Map(groups.map((g) => [g.key, { ...g, rows: g.items.map(chatRow) }]));
  const loose: SidebarRow[] = [];
  const unfiled: CodeChatSummary[] = [];
  const fromFolders = new Map<string, number>();
  for (const s of view.show === "chats" ? [] : sessions) {
    const mark = marks[s.id];
    // What you pinned stays, however long ago it was.
    if (mark?.pinned) {
      pinned.push(codeRow(s));
      continue;
    }
    if (codeRow(s).at < after) continue;
    const id = grouping ? codeProjectId(s, marks) : undefined;
    const project = id ? projects.find((p) => p.id === id) : undefined;
    if (!project) {
      unfiled.push(s);
      continue;
    }
    const key = keyOf(project);
    let group = inProject.get(key);
    if (!group) inProject.set(key, (group = { project, key, items: [], rows: [] }));
    // A linked folder can hold hundreds: the latest show here, and the project's page has all.
    if (!mark?.project) {
      const count = fromFolders.get(key) ?? 0;
      fromFolders.set(key, count + 1);
      if (count >= shown) continue;
    }
    group.rows.push(codeRow(s));
  }
  // `sessions` come latest first, so these are the latest.
  const listed = unfiled.slice(0, shown);
  const folders = new Map<string, { key: string; name: string; rows: SidebarRow[] }>();
  for (const s of grouping ? listed : []) {
    const key = repoOf(s.folder);
    let folder = folders.get(key);
    if (!folder) folders.set(key, (folder = { key, name: s.project, rows: [] }));
    folder.rows.push(codeRow(s));
  }
  loose.push(...rest.map(chatRow), ...(grouping ? [] : listed.map(codeRow)));

  const sorted = <T extends { rows: SidebarRow[] }>(list: T[], name: (g: T) => string) => {
    for (const g of list) g.rows.sort(order);
    const newest = (g: T) => Math.max(...g.rows.map((r) => r.at));
    return list.sort((a, b) =>
      view.sort === "name" ? name(a).localeCompare(name(b)) : newest(b) - newest(a),
    );
  };
  loose.sort(order);
  return {
    pinned: pinned.sort(order),
    projects: sorted([...inProject.values()], (g) => g.project.name).map((g) => ({
      ...g,
      /** Chats from linked folders left for the project's page. */
      more: Math.max(0, (fromFolders.get(g.key) ?? 0) - shown),
    })),
    folders: sorted([...folders.values()], (g) => g.name),
    dates: view.group === "date" ? byDate(loose, now) : [],
    rest: view.group === "date" ? [] : loose,
    hidden: Math.max(0, unfiled.length - shown),
  };
}

/**
 * The search filter's projects: every project, by name (with its library when two share a
 * name), then ids chats point to that no project has, so those chats can still be found.
 */
export function projectOptions(projects: LoadedProject[], items: SidebarItem[]): ProjectOption[] {
  const names = new Map<string, number>();
  for (const p of projects) names.set(p.name, (names.get(p.name) ?? 0) + 1);
  const options: ProjectOption[] = [...projects]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({
      key: keyOf(p),
      label: (names.get(p.name) ?? 0) > 1 ? `${p.name} (${p.libraryLabel})` : p.name,
      query: {
        project: { id: p.id ?? null, libraryId: p.libraryId, folder: p.folder, name: p.name },
      },
    }));
  const known = new Set(projects.flatMap((p) => (p.id ? [p.id] : [])));
  const unknown = [...new Set(items.flatMap((i) => (i.projectId ? [i.projectId] : [])))]
    .filter((id) => !known.has(id))
    .sort();
  for (const id of unknown)
    options.push({ key: `id:${id}`, label: `Unknown project (${id})`, query: { projectId: id } });
  return options;
}
