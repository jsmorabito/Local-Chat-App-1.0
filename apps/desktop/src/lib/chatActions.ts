// What the sidebar's "⋯" menu does to a chat: pin, archive, rename, move, delete. Pin and archive
// are tags in the chat's frontmatter, so they travel with the file and show in Obsidian too.
import { autoChats } from "./modes";
import { listChats, moveChatProcesses } from "./backend";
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
import { CHANNEL_TAG, MAIN_TAG, TOPIC_TAG } from "./quickThread";
import { SUBAGENT_TAG } from "./subagent";

export const PIN_TAG = "pinned";
export const ARCHIVE_TAG = "archived";

export const isPinned = (item: Pick<SidebarItem, "tags">): boolean =>
  !!item.tags?.includes(PIN_TAG);
export const isArchived = (item: Pick<SidebarItem, "tags">): boolean =>
  !!item.tags?.includes(ARCHIVE_TAG);

/** Like Claude Duet: one main thread, plus optional channels for topics, all sharing one memory. */
export const isMain = (item: Pick<SidebarItem, "tags">): boolean => !!item.tags?.includes(MAIN_TAG);
export const isChannel = (item: Pick<SidebarItem, "tags">): boolean =>
  !!item.tags?.some((t) => t === TOPIC_TAG || t === CHANNEL_TAG);

export interface ChatSections {
  /** The one main thread, when it exists and isn't archived. */
  main?: SidebarItem;
  /** Channels that aren't archived. */
  channels: SidebarItem[];
  /** Pinned chats that aren't archived. */
  pinned: SidebarItem[];
  /** Chats helpers made (tagged `subagent`), apart from the rest. */
  helpers: SidebarItem[];
  /** Everything else that isn't archived. */
  rest: SidebarItem[];
  archived: SidebarItem[];
}

/**
 * Splits the sidebar's chats into channels, pinned, ordinary and archived. A channel stays in
 * the channels group even when pinned; an archived chat is never pinned or a channel here.
 */
export function splitChats(items: SidebarItem[]): ChatSections {
  const out: ChatSections = { channels: [], pinned: [], rest: [], archived: [], helpers: [] };
  for (const item of items) {
    // A helper's chat is kept out of the main list so it doesn't bury yours.
    if (item.tags?.includes(SUBAGENT_TAG)) out.helpers.push(item);
    else if (isArchived(item)) out.archived.push(item);
    else if (isMain(item) && !out.main) out.main = item;
    else if (isChannel(item)) out.channels.push(item);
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

/** Turns a chat into a channel, or back into an independent chat. */
export async function setChannel(ref: ChatRef, channel: boolean): Promise<void> {
  const open = await openChatFile(ref);
  const fields = open.chat.frontmatter.fields;
  const tags = new Set(fields.tags ?? []);
  if (channel) tags.add(TOPIC_TAG);
  else {
    tags.delete(TOPIC_TAG);
    tags.delete(CHANNEL_TAG);
  }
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

/** Adds a chat to a project, or takes it out. The file stays where it is. */
export async function setChatProject(
  ref: ChatRef,
  project: { id: string; name: string } | null,
): Promise<void> {
  const open = await openChatFile(ref);
  const fields = open.chat.frontmatter.fields;
  if (project) {
    fields.projectId = project.id;
    fields.project = project.name;
  } else {
    delete fields.projectId;
    delete fields.project;
  }
  await saveChatFile(open, false);
}

/** A chat's key changed (it was renamed or moved): what is kept per key follows it. Approvals and
 *  the commands it started in the background would otherwise be left under the old key. */
export async function chatKeyChanged(from: string, to: string): Promise<void> {
  autoChats.follow(from, to);
  await moveChatProcesses(from, to).catch(() => {});
}

/** Renames the chat (its title and its file). Returns where it is now. */
export async function renameChat(ref: ChatRef, title: string): Promise<ChatRef> {
  const renamed = await renameChatFile(await openChatFile(ref), title);
  await chatKeyChanged(keyOf(ref), keyOf(renamed.ref));
  return renamed.ref;
}

export async function moveChat(ref: ChatRef, libraryId: string): Promise<ChatRef> {
  const moved = await moveChatFile(await openChatFile(ref), libraryId);
  await chatKeyChanged(keyOf(ref), keyOf(moved.ref));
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
