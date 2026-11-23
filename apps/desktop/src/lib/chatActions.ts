// What the sidebar's "⋯" menu does to a chat: pin, archive, rename, move, delete. Pin and archive
// are tags in the chat's frontmatter, so they travel with the file and show in Obsidian too.
import { listChats } from "./backend";
import { toItem, type SidebarItem } from "./chatList";
import {
  deleteChatFile,
  keyOf,
  moveChatFile,
  openChatFile,
  renameChatFile,
  saveChatFile,
  type ChatRef,
} from "./chats";

export const PIN_TAG = "pinned";
export const ARCHIVE_TAG = "archived";

export const isPinned = (item: Pick<SidebarItem, "tags">): boolean =>
  !!item.tags?.includes(PIN_TAG);
export const isArchived = (item: Pick<SidebarItem, "tags">): boolean =>
  !!item.tags?.includes(ARCHIVE_TAG);

export interface ChatSections {
  /** Pinned chats that aren't archived. */
  pinned: SidebarItem[];
  /** Everything else that isn't archived. */
  rest: SidebarItem[];
  archived: SidebarItem[];
}

/** Splits the sidebar's chats into pinned, ordinary and archived (an archived chat is never pinned). */
export function splitChats(items: SidebarItem[]): ChatSections {
  const out: ChatSections = { pinned: [], rest: [], archived: [] };
  for (const item of items) {
    if (isArchived(item)) out.archived.push(item);
    else if (isPinned(item)) out.pinned.push(item);
    else out.rest.push(item);
  }
  return out;
}

/** Adds or removes one tag on a chat, without changing its "updated" time. */
export async function setChatTag(ref: ChatRef, tag: string, on: boolean): Promise<void> {
  const open = await openChatFile(ref);
  const fields = open.chat.frontmatter.fields;
  const tags = new Set(fields.tags ?? []);
  if (on) tags.add(tag);
  else tags.delete(tag);
  fields.tags = [...tags];
  await saveChatFile(open, false);
}

/** Pinning or archiving one undoes the other: archived chats leave the pinned list. */
export async function setPinned(ref: ChatRef, pinned: boolean): Promise<void> {
  await setChatTag(ref, PIN_TAG, pinned);
}

export async function setArchived(ref: ChatRef, archived: boolean): Promise<void> {
  const open = await openChatFile(ref);
  const fields = open.chat.frontmatter.fields;
  const tags = new Set(fields.tags ?? []);
  if (archived) {
    tags.add(ARCHIVE_TAG);
    tags.delete(PIN_TAG);
  } else {
    tags.delete(ARCHIVE_TAG);
  }
  fields.tags = [...tags];
  await saveChatFile(open, false);
}

/** Renames the chat (its title and its file). Returns where it is now. */
export async function renameChat(ref: ChatRef, title: string): Promise<ChatRef> {
  const renamed = await renameChatFile(await openChatFile(ref), title);
  return renamed.ref;
}

export async function moveChat(ref: ChatRef, libraryId: string): Promise<ChatRef> {
  const moved = await moveChatFile(await openChatFile(ref), libraryId);
  return moved.ref;
}

/** Moves the chat to its library's `.trash`. Attachments other branches of the thread use stay. */
export async function trashChat(ref: ChatRef): Promise<void> {
  const open = await openChatFile(ref);
  const key = keyOf(ref);
  const me = toItem({
    libraryId: ref.libraryId,
    libraryLabel: "",
    path: ref.path,
    frontmatter: "",
    modifiedMs: null,
  });
  const thread =
    open.chat.frontmatter.fields.branch?.root ?? open.chat.frontmatter.fields.id ?? me.key;
  const list = await listChats();
  const shared = list.chats.some((c) => {
    const item = toItem(c);
    return item.thread === thread && item.key !== key;
  });
  await deleteChatFile(open, shared);
}
