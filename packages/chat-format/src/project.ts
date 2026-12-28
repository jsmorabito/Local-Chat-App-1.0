// Projects (docs/chat-format.md §7): a folder `<…>/Projects/<slug>/` with a `PROJECT.md` in the
// plugin's format plus an `id`. The file holds the name, description, reference files
// (`pinned-notes`) and, as its body, the shared instructions. It doesn't list its chats: a chat
// joins with `project-id` (version 0 chats by folder, then by name).
//
// The plugin reads `PROJECT.md` line by line (`name: …`, a `- item` list for `pinned-notes`), so
// writers keep `name` and `description` on one line and write lists as block sequences. Keys this
// code doesn't know, and comments, are kept.
import { parseDocument, isMap, type Document } from "yaml";
import { ChatFormatError, type ChatFormatWarning } from "./errors.js";
import { joinFile, splitFile } from "./file.js";

export interface Project {
  /** Display name. Falls back to the folder slug, as in the plugin. */
  name: string;
  description: string;
  /** Stable id (a UUID); absent in plugin-created projects until the app first changes them. */
  id?: string;
  /** Reference files: paths relative to the library root, added to every chat in the project. */
  pinnedNotes: string[];
  created?: string;
  /** The id of the linked Task App (or other task app) project, if any. */
  taskAppProject?: string;
  /** The id of the linked task app team, whose issues the project page lists. */
  taskAppTeam?: string;
  /** The linked GitHub repository, as `owner/name`. */
  githubRepo?: string;
  /** The name of the Linear connector whose workspace is linked. */
  linearWorkspace?: string;
  /** Links kept with the project, each a Markdown link (`[Title](https://…)`) or a bare address. */
  resources?: string[];
  /** The body: shared instructions, added before each chat's own system prompt. */
  instructions: string;
}

export interface ParsedProject {
  project: Project;
  warnings: ChatFormatWarning[];
}

function str(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Date) return v.toISOString();
  return undefined;
}

function strList(v: unknown): string[] | undefined {
  if (v === null || v === undefined) return [];
  if (typeof v === "string") return v.trim() ? [v] : [];
  if (Array.isArray(v)) {
    const items = v.map(str);
    if (items.every((x) => x !== undefined))
      return (items as string[]).filter((x) => x.trim() !== "");
  }
  return undefined;
}

function readDoc(frontmatter: string): Document {
  const doc = parseDocument(frontmatter, { uniqueKeys: true });
  if (doc.errors.length > 0)
    throw new ChatFormatError(
      "invalid-yaml",
      `Invalid YAML in PROJECT.md: ${doc.errors[0]!.message}`,
    );
  if (doc.contents !== null && !isMap(doc.contents))
    throw new ChatFormatError(
      "not-a-mapping",
      "PROJECT.md frontmatter is not a key: value mapping",
    );
  return doc;
}

/**
 * Read a `PROJECT.md`. `slug` is the project's folder name, used as the name when the file has
 * none. A file without frontmatter is all instructions, as the plugin reads it.
 */
export function parseProject(text: string, slug: string): ParsedProject {
  const warnings: ChatFormatWarning[] = [];
  let split;
  try {
    split = splitFile(text);
  } catch {
    const body = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    return {
      project: { name: slug, description: "", pinnedNotes: [], instructions: body.trim() },
      warnings,
    };
  }
  const doc = readDoc(split.frontmatter);
  const data = (doc.toJS() ?? {}) as Record<string, unknown>;
  const field = (key: string): string | undefined => {
    if (!(key in data)) return undefined;
    const v = str(data[key]);
    if (v === undefined)
      warnings.push({
        code: "unexpected-shape",
        key,
        message: `"${key}" has an unexpected value; it is kept as written but not used`,
      });
    return v;
  };
  let pinnedNotes = strList(data["pinned-notes"]);
  if (pinnedNotes === undefined) {
    warnings.push({
      code: "unexpected-shape",
      key: "pinned-notes",
      message: `"pinned-notes" has an unexpected value; it is kept as written but not used`,
    });
    pinnedNotes = [];
  }
  const resources = strList(data["resources"]);
  if (resources === undefined)
    warnings.push({
      code: "unexpected-shape",
      key: "resources",
      message: `"resources" has an unexpected value; it is kept as written but not used`,
    });
  const name = field("name")?.trim();
  const id = field("id")?.trim();
  const created = field("created");
  const taskAppProject = field("task-app-project")?.trim();
  const taskAppTeam = field("task-app-team")?.trim();
  const githubRepo = field("github-repo")?.trim();
  const linearWorkspace = field("linear-workspace")?.trim();
  return {
    project: {
      name: name || slug,
      description: field("description") ?? "",
      ...(id ? { id } : {}),
      pinnedNotes,
      ...(created !== undefined ? { created } : {}),
      ...(taskAppProject ? { taskAppProject } : {}),
      ...(taskAppTeam ? { taskAppTeam } : {}),
      ...(githubRepo ? { githubRepo } : {}),
      ...(linearWorkspace ? { linearWorkspace } : {}),
      ...(resources?.length ? { resources } : {}),
      instructions: split.body.trim(),
    },
    warnings,
  };
}

const oneLine = (s: string) => s.replace(/\s*[\r\n]+\s*/g, " ").trim();

/**
 * Write `project` into an existing `PROJECT.md` (or a new one when `text` is undefined). Keys
 * this code doesn't know, comments and unchanged values are kept as they were.
 */
export function serializeProject(project: Project, text?: string, slug?: string): string {
  let doc: Document;
  let before: Partial<Project> = {};
  let unread = false;
  if (text !== undefined) {
    let split;
    try {
      split = splitFile(text);
    } catch {
      split = null;
    }
    doc = split ? readDoc(split.frontmatter) : parseDocument("");
    // `slug` is the folder name, what a missing `name` reads as; without it the current name is.
    if (split) {
      const parsed = parseProject(text, slug ?? project.name);
      before = parsed.project;
      unread = parsed.warnings.some((w) => w.key === "resources");
    }
  } else {
    doc = parseDocument("");
  }
  if (doc.contents === null) doc.contents = doc.createNode({}) as never;
  const set = (key: string, value: unknown, previous: unknown) => {
    // Unchanged values keep their original text (quoting, style, comments). In a file that
    // exists, a key it never had isn't added just to write down its default (a vault note
    // used as a project has no `name` or `pinned-notes`).
    if ((doc.has(key) || text !== undefined) && JSON.stringify(previous) === JSON.stringify(value))
      return;
    doc.set(key, value);
  };
  set("name", oneLine(project.name), before.name);
  set("description", oneLine(project.description), before.description);
  if (project.id !== undefined) set("id", project.id, before.id);
  set("pinned-notes", [...project.pinnedNotes], before.pinnedNotes);
  if (project.created !== undefined) set("created", project.created, before.created);
  if (project.taskAppProject)
    set("task-app-project", project.taskAppProject, before.taskAppProject);
  else if (doc.has("task-app-project")) doc.delete("task-app-project");
  if (project.taskAppTeam) set("task-app-team", project.taskAppTeam, before.taskAppTeam);
  else if (doc.has("task-app-team")) doc.delete("task-app-team");
  if (project.githubRepo) set("github-repo", project.githubRepo, before.githubRepo);
  else if (doc.has("github-repo")) doc.delete("github-repo");
  if (project.linearWorkspace)
    set("linear-workspace", project.linearWorkspace, before.linearWorkspace);
  else if (doc.has("linear-workspace")) doc.delete("linear-workspace");
  // Only written when it changed, and never over a value this code can't read.
  if (
    !unread &&
    JSON.stringify(before.resources ?? []) !== JSON.stringify(project.resources ?? [])
  ) {
    if (project.resources?.length) doc.set("resources", [...project.resources]);
    else doc.delete("resources");
  }
  // The plugin reads `pinned-notes` as a block list (`  - item`), so write it as one.
  const list = doc.get("pinned-notes", true) as { flow?: boolean } | undefined;
  if (list && typeof list === "object" && project.pinnedNotes.length > 0) list.flow = false;
  const frontmatter = doc.toString({ indentSeq: true, lineWidth: 0 });
  const body = project.instructions.trim();
  return joinFile(frontmatter, body ? `\n${body}\n` : "");
}

/** A new project, as the app creates it. */
export function newProject(name: string, id: string, created: string, description = ""): Project {
  return {
    name: oneLine(name),
    description: oneLine(description),
    id,
    pinnedNotes: [],
    created,
    instructions: "",
  };
}

/** The folder name for a new project, the way the plugin makes it. */
export function projectSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^\w\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "project"
  );
}

/**
 * Where a library-relative path sits relative to a project folder: the project's folder path
 * (`…/Projects/<slug>`) for a `PROJECT.md` or a chat under its `chats/`, else null.
 */
export function projectFolderOf(path: string): { folder: string; slug: string } | null {
  const parts = path.split("/");
  for (let i = parts.length - 2; i >= 1; i--) {
    if (parts[i - 1] !== "Projects") continue;
    const rest = parts.slice(i + 1);
    const isProjectFile = rest.length === 1 && /^PROJECT\.md(\.md)?$/.test(rest[0]!);
    const isChat = rest.length >= 2 && rest[0] === "chats";
    if (isProjectFile || isChat)
      return { folder: parts.slice(0, i + 1).join("/"), slug: parts[i]! };
  }
  return null;
}

/** A project as found on disk, for matching chats to it. */
export interface ProjectRef {
  /** Library-relative folder, for example `AI/Projects/apollo-research`. */
  folder: string;
  id?: string;
  name: string;
}

/**
 * The project a chat belongs to (§7): by `project-id` first; a chat without one (version 0) by
 * its folder, then by its `project` name. Returns undefined when none matches.
 */
export function projectForChat<P extends ProjectRef>(
  chat: { projectId?: string; project?: string },
  chatPath: string,
  projects: P[],
): P | undefined {
  if (chat.projectId) return projects.find((p) => p.id === chat.projectId);
  const where = projectFolderOf(chatPath);
  if (where) {
    const byFolder = projects.find((p) => p.folder === where.folder);
    if (byFolder) return byFolder;
  }
  if (chat.project) {
    const name = chat.project.trim().toLowerCase();
    const named = projects.filter((p) => p.name.trim().toLowerCase() === name);
    // Two projects with the same name: ambiguous, so neither.
    if (named.length === 1) return named[0];
  }
  return undefined;
}
