// Turns the backend's chat listing into sidebar items, parsing frontmatter with the shared
// chat-format package (the same parser the plugin will use).
import { parseFrontmatter } from "@local-chat/chat-format";

export interface ChatListing {
  libraryId: string;
  libraryLabel: string;
  path: string;
  frontmatter: string;
  modifiedMs: number | null;
}

export interface LibraryProblem {
  libraryId: string;
  message: string;
}

export interface ChatList {
  chats: ChatListing[];
  problems: LibraryProblem[];
}

export interface SidebarItem {
  /** Stable key: library id + path. */
  key: string;
  libraryId: string;
  libraryLabel: string;
  path: string;
  title: string;
  /** Last update in ms (frontmatter `updated`, else file time). */
  updated: number;
  id?: string;
  /** Frontmatter `project-id`, when the chat belongs to a project. */
  projectId?: string;
  /** Frontmatter `project` (the display name; version 0 chats have only this). */
  projectName?: string;
  /** Frontmatter `tags`, when it has any. */
  tags?: string[];
  /** Thread this chat belongs to (chat-format.md §6). */
  thread: string;
  /** How many chats (root + branches) the thread has. */
  branchCount: number;
  /** The frontmatter couldn't be parsed; the item is shown with its file name. */
  unreadable: boolean;
}

function fileTitle(path: string): string {
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.md$/i, "");
}

export function toItem(listing: ChatListing): SidebarItem {
  const key = `${listing.libraryId}/${listing.path}`;
  const base = {
    key,
    libraryId: listing.libraryId,
    libraryLabel: listing.libraryLabel,
    path: listing.path,
    branchCount: 1,
  };
  try {
    const { fields } = parseFrontmatter(listing.frontmatter).frontmatter;
    const updated = Date.parse(fields.updated ?? "") || listing.modifiedMs || 0;
    const title = fields.title?.trim() || fileTitle(listing.path);
    return {
      ...base,
      title,
      updated,
      ...(fields.id ? { id: fields.id } : {}),
      ...(fields.projectId ? { projectId: fields.projectId } : {}),
      ...(fields.project ? { projectName: fields.project } : {}),
      ...(fields.tags?.length ? { tags: fields.tags } : {}),
      thread: fields.branch?.root ?? fields.id ?? key,
      unreadable: false,
    };
  } catch {
    return {
      ...base,
      title: fileTitle(listing.path),
      updated: listing.modifiedMs ?? 0,
      thread: key,
      unreadable: true,
    };
  }
}

/** One item per thread (the most recently updated chat in it), newest first. */
export function sidebarItems(list: ChatList): SidebarItem[] {
  const threads = new Map<string, SidebarItem[]>();
  for (const listing of list.chats) {
    const item = toItem(listing);
    const group = threads.get(item.thread) ?? [];
    group.push(item);
    threads.set(item.thread, group);
  }
  const items: SidebarItem[] = [];
  for (const group of threads.values()) {
    group.sort((a, b) => b.updated - a.updated);
    items.push({ ...group[0]!, branchCount: group.length });
  }
  return items.sort((a, b) => b.updated - a.updated || a.title.localeCompare(b.title));
}
