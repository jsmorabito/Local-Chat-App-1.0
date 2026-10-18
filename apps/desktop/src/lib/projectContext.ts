// What a project adds to every chat in it (task 8.2a, chat-format.md §7): its shared
// instructions and its reference files, before the chat's own system prompt. The blocks are the
// plugin's (ChatContainer: "# Project Instructions: …", "# Pinned Project Notes"), so a project
// reads the same to the model in either app.
import { projectForChat, type ChatFields } from "@local-chat/chat-format";
import { readReferenceFile } from "./backend";
import type { LoadedProject } from "./projects";

export type ReferenceReader = (
  libraryId: string,
  path: string,
) => Promise<{ text: string; truncated: boolean }>;

export const SECTION_BREAK = "\n\n---\n\n";

/**
 * The project a chat belongs to. A `project-id` can point to a project in any library; folder
 * and name matches (version 0 chats) only count within the chat's own library.
 */
export function chatProject(
  fields: Pick<ChatFields, "projectId" | "project">,
  libraryId: string,
  path: string,
  projects: LoadedProject[],
): LoadedProject | undefined {
  if (fields.projectId) return projects.find((p) => p.id === fields.projectId);
  return projectForChat(
    fields,
    path,
    projects.filter((p) => p.libraryId === libraryId),
  );
}

/** The project's part of the system prompt, and notes about reference files that couldn't be read. */
export async function projectContext(
  project: Pick<LoadedProject, "name" | "instructions" | "pinnedNotes" | "libraryId">,
  read: ReferenceReader = readReferenceFile,
): Promise<{ text: string; notices: string[] }> {
  const parts: string[] = [];
  const notices: string[] = [];
  if (project.instructions.trim())
    parts.push(`# Project Instructions: ${project.name}\n\n${project.instructions.trim()}`);
  const blocks: string[] = [];
  for (const path of project.pinnedNotes) {
    try {
      const file = await read(project.libraryId, path);
      const name = path.split("/").at(-1)!.replace(/\.md$/i, "");
      blocks.push(
        `### ${name}\nPath: \`${path}\`\n\n${file.text}${file.truncated ? "\n\n[cut: the file is longer than 100 KB]" : ""}`,
      );
      if (file.truncated) notices.push(`Only the first 100 KB of ${path} was sent.`);
    } catch (e) {
      notices.push(
        `The project's reference file ${path} couldn't be read: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  if (blocks.length > 0) parts.push(`# Pinned Project Notes\n\n${blocks.join(SECTION_BREAK)}`);
  return { text: parts.join(SECTION_BREAK), notices };
}

/** The whole system prompt: the project's part, then the chat's own (or the default). */
export function combineSystem(project: string, chat: string | undefined): string | undefined {
  const all = [project.trim(), chat?.trim() ?? ""].filter((s) => s !== "");
  return all.length > 0 ? all.join(SECTION_BREAK) : undefined;
}
