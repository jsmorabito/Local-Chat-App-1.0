// Projects in the app (task 8.1b): Rust finds and moves the PROJECT.md files; this reads and
// writes them with the shared chat-format package, so the plugin and the app agree on them.
import {
  newProject,
  parseProject,
  projectSlug,
  serializeProject,
  type Project,
} from "@local-chat/chat-format";
import {
  CHATS_CHANGED,
  createProjectFolder,
  listProjects,
  writeProjectFile,
  type ProjectListing,
} from "./backend";

export interface LoadedProject extends Project {
  libraryId: string;
  libraryLabel: string;
  folder: string;
  path: string;
  /** The file as read, so a save keeps what this app doesn't know. */
  text: string;
  version: string;
}

export interface LoadedProjects {
  projects: LoadedProject[];
  /** Where each library puts new projects, by library id. */
  projectsFolders: Map<string, string>;
  /** Files that couldn't be read, and libraries that couldn't be scanned. */
  problems: string[];
}

function load(l: ProjectListing): LoadedProject {
  return {
    ...parseProject(l.text, l.slug).project,
    libraryId: l.libraryId,
    libraryLabel: l.libraryLabel,
    folder: l.folder,
    path: l.path,
    text: l.text,
    version: l.version,
  };
}

export async function loadProjects(): Promise<LoadedProjects> {
  const list = await listProjects();
  const projects: LoadedProject[] = [];
  const problems = list.problems.map((p) => p.message);
  for (const l of list.projects) {
    try {
      projects.push(load(l));
    } catch (e) {
      problems.push(`${l.libraryLabel}: ${l.path}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return {
    projects,
    projectsFolders: new Map(list.projectsFolders.map((f) => [f.libraryId, f.folder])),
    problems,
  };
}

export type SaveProjectResult =
  | { status: "saved"; project: LoadedProject }
  /** Changed outside the app since it was read; `current` is what's there now (null: gone). */
  | { status: "conflict"; current: LoadedProject | null };

/**
 * Save changes to a project. A project the plugin made has no `id`; it gets one now, the first
 * time the app changes it (chat-format.md §7).
 */
export async function saveProject(
  project: LoadedProject,
  changes: Partial<Project>,
): Promise<SaveProjectResult> {
  const { libraryId, libraryLabel, folder, path, text, version, ...current } = project;
  const next: Project = { ...current, ...changes, id: current.id ?? crypto.randomUUID() };
  const out = serializeProject(next, text, folder.split("/").at(-1));
  const result = await writeProjectFile(libraryId, path, out, version);
  if (result.status === "conflict") {
    const slug = folder.split("/").at(-1)!;
    return {
      status: "conflict",
      current: result.current
        ? load({
            libraryId,
            libraryLabel,
            folder,
            slug,
            path,
            text: result.current.text,
            version: result.current.version,
            modifiedMs: result.current.modifiedMs,
          })
        : null,
    };
  }
  return {
    status: "saved",
    project: { ...next, libraryId, libraryLabel, folder, path, text: out, version: result.version },
  };
}

/** The project's id. One the plugin made gets one now, so chats can point to it. */
export async function ensureProjectId(project: LoadedProject): Promise<string> {
  if (project.id) return project.id;
  const saved = await saveProject(project, {});
  if (saved.status === "conflict" || !saved.project.id)
    throw new Error("The project was changed outside Interfacer. Try again.");
  // The sidebar holds its own copy of the projects, which has no id for this one yet.
  window.dispatchEvent(new Event(CHATS_CHANGED));
  return saved.project.id;
}

/** Create a project in a library's projects folder; returns where it was made. */
export async function createProject(
  libraryId: string,
  projectsFolder: string,
  name: string,
  description = "",
): Promise<{ folder: string; path: string; project: Project }> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("A project needs a name");
  const project = newProject(trimmed, crypto.randomUUID(), new Date().toISOString(), description);
  const made = await createProjectFolder(
    libraryId,
    projectsFolder,
    projectSlug(trimmed),
    serializeProject(project),
  );
  return { ...made, project };
}
