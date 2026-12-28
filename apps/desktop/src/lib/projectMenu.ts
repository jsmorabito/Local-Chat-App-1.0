// The "Add to project" part of a chat's menu, for your chats and code chats alike.
import type { MenuEntry } from "../components/ui/MenuList.svelte";
import type { LoadedProject } from "./projects";
import { href } from "./router";

export function projectMenu(
  projects: LoadedProject[],
  /** The project the chat is in now. */
  current: LoadedProject | undefined,
  add: (project: LoadedProject) => void,
  /** Left out when the chat can't be taken out of its project. */
  remove?: () => void,
): MenuEntry[] {
  if (projects.length === 0)
    return [
      { label: "New project…", onselect: () => (location.hash = href({ name: "projects" })) },
    ];
  const count = (labels: string[]) => (label: string) => labels.filter((l) => l === label).length;
  const names = count(projects.map((p) => p.name));
  const inLibrary = (p: LoadedProject) => `${p.name} (${p.libraryLabel})`;
  const libraryNames = count(projects.map(inLibrary));
  // The menu needs each label to differ: add the library, then the folder, until they do.
  const labelOf = (p: LoadedProject) => {
    if (names(p.name) < 2) return p.name;
    return libraryNames(inLibrary(p)) < 2 ? inLibrary(p) : `${p.name} (${p.folder})`;
  };
  return [
    {
      type: "submenu",
      label: "Add to project",
      items: [...projects]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => ({
          label: labelOf(p),
          checked: current?.path === p.path && current.libraryId === p.libraryId,
          onselect: () => add(p),
        })),
    },
    ...(current && remove ? [{ label: "Remove from project", onselect: remove }] : []),
  ];
}
