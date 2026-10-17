// The chats of a conversation thread (chat-format.md §6), for the branch switcher.
import { parseChat } from "@local-chat/chat-format";
import { listChats, readChat } from "./backend";
import type { ThreadMember } from "./branches";
import { toItem } from "./chatList";
import { keyOf, type OpenChat } from "./chats";

export interface ThreadInfo {
  current: ThreadMember;
  others: ThreadMember[];
  /** Every chat path in the current chat's library, for naming a new branch. */
  libraryPaths: string[];
}

const createdOf = (iso: string | undefined) => Date.parse(iso ?? "") || 0;

export function memberOf(key: string, chat: OpenChat["chat"]): ThreadMember {
  return {
    key,
    ids: chat.body.messages.map((m, i) => m.meta?.id ?? `#${i}`),
    created: createdOf(chat.frontmatter.fields.created),
  };
}

export async function loadThread(open: OpenChat): Promise<ThreadInfo> {
  const key = keyOf(open.ref);
  const fields = open.chat.frontmatter.fields;
  const thread = fields.branch?.root ?? fields.id ?? key;
  const list = await listChats();
  const libraryPaths = list.chats
    .filter((c) => c.libraryId === open.ref.libraryId)
    .map((c) => c.path);
  const others: ThreadMember[] = [];
  for (const listing of list.chats) {
    const item = toItem(listing);
    if (item.key === key || item.thread !== thread) continue;
    try {
      const file = await readChat(item.libraryId, item.path);
      others.push(memberOf(item.key, parseChat(file.text).chat));
    } catch {
      // Gone or unreadable since the listing: just not offered.
    }
  }
  return { current: memberOf(key, open.chat), others, libraryPaths };
}
