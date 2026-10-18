// The sidebar grouped by project (task 8.3), and the projects offered in the search filter.
import type { SidebarItem } from "./chatList";
import { chatProject } from "./projectContext";
import type { LoadedProject } from "./projects";
import type { ProjectOption } from "./searchView";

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
