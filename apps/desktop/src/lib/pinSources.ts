// Everything that can be pinned, as pins: your chats, projects, artifacts and open tasks.
import { listArtifacts, listChats } from "./backend";
import { sidebarItems, toItem } from "./chatList";
import { parseChecklist, readChecklist } from "./checklist";
import { sourcesOf } from "./connectorData";
import type { Pin } from "./pins";
import { loadProjects } from "./projects";
import { loadTasks, readers } from "./taskList";

/**
 * Chats. With `all`, every chat in every thread, so a pinned branch is still found; without it,
 * one for each thread, as the sidebar lists them.
 */
export async function chatPins(all = false): Promise<Pin[]> {
  const list = await listChats();
  const items = all ? list.chats.map(toItem) : sidebarItems(list);
  return items.map((c) => ({
    kind: "chat",
    ref: c.key,
    title: c.title,
    detail: c.projectName ?? c.libraryLabel,
    ...(c.id ? { id: c.id } : {}),
  }));
}

export async function projectPins(): Promise<Pin[]> {
  const { projects } = await loadProjects();
  return projects.map((p) => ({
    kind: "project",
    ref: `${p.libraryId}/${p.folder}`,
    title: p.name,
    detail: p.libraryLabel,
  }));
}

export async function artifactPins(): Promise<Pin[]> {
  return (await listArtifacts()).map((a) => ({
    kind: "artifact",
    ref: `${a.libraryId}/${a.path}`,
    title: a.title,
    detail: a.libraryLabel,
  }));
}

/** Open tasks: your checklist's, then your task apps'. An app that can't be read is left out. */
export async function taskPins(): Promise<Pin[]> {
  const local: Pin[] = await readChecklist()
    .then((text) =>
      parseChecklist(text)
        .filter((i) => !i.done)
        .map((i): Pin => ({
          kind: "task",
          ref: `checklist/${i.text}`,
          title: i.text,
          detail: "Checklist",
        })),
    )
    // No chat folder yet, so there is no checklist.
    .catch(() => []);
  const tools = await sourcesOf().catch(() => []);
  if (readers(tools).length === 0) return local;
  const { tasks } = await loadTasks(tools);
  return [
    ...local,
    ...tasks.map((t): Pin => ({
      kind: "task",
      ref: t.key,
      title: t.title,
      detail: `${t.identifier} · ${t.connection}`,
      url: t.url,
    })),
  ];
}
