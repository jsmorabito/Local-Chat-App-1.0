// Branching (task 4.5, chat-format.md §6). Editing a user message or regenerating a reply never
// rewrites the chat: it creates a branch, a complete chat file of its own that copies the
// messages before the change (same ids) and records where it split off. The old plugin sees an
// ordinary chat.
import { parseChat, serializeChat, type Chat, type Message } from "@local-chat/chat-format";
import { createChat, readChat } from "./backend";
import { newMessageId, saveChatFile, type OpenChat } from "./chats";

export type BranchOp =
  /** A new reply in place of assistant message `messageId`. */
  | { kind: "regenerate"; messageId: string }
  /** User message `messageId` sent again with new text. */
  | { kind: "edit"; messageId: string; text: string };

const nowIso = () => new Date().toISOString();

/**
 * The branch chat for `op` on `parent` (which must have an id). For a regenerate it ends with
 * the user message before the reply, ready for a new one; for an edit, with the edited message.
 */
export function buildBranch(parent: Chat, op: BranchOp, now = nowIso()): Chat {
  const fields = parent.frontmatter.fields;
  if (!fields.id) throw new Error("Save the chat once before branching it");
  const messages = parent.body.messages;
  const index = messages.findIndex((m) => m.meta?.id === op.messageId);
  if (index < 0) throw new Error("That message isn't in this chat any more");
  const target = messages[index]!;
  const want = op.kind === "regenerate" ? "assistant" : "user";
  if (target.role !== want)
    throw new Error(
      op.kind === "regenerate"
        ? "Only replies can be regenerated"
        : "Only your messages can be edited",
    );
  if (op.kind === "edit" && !op.text.trim() && !(target.parts ?? []).some((p) => p.type !== "text"))
    throw new Error("An edited message can't be empty");

  // A deep copy that keeps each message's raw text, so shared messages are written unchanged.
  const branch = parseChat(serializeChat(parent)).chat;
  const kept = branch.body.messages.slice(0, index);
  const at = index > 0 ? (messages[index - 1]!.meta?.id ?? "") : "";
  if (kept.some((m) => !m.meta?.id))
    throw new Error("Some messages in this chat have no id; save it once before branching");
  if (op.kind === "edit") {
    const nonText = (target.parts ?? []).filter((p) => p.type !== "text");
    const edited: Message = {
      role: "user",
      meta: { id: newMessageId(), time: now, "edited-from": op.messageId },
      text: op.text,
      ...(nonText.length > 0
        ? {
            parts: [
              ...(op.text.trim() ? [{ type: "text" as const, text: op.text }] : []),
              ...nonText,
            ],
          }
        : {}),
    };
    kept.push(edited);
  }
  branch.body.messages = kept;
  const f = branch.frontmatter.fields;
  f.id = crypto.randomUUID();
  // `at` is empty when the very first message is edited: nothing is shared then.
  f.branch = { root: fields.branch?.root ?? fields.id, parent: fields.id, at };
  f.created = now;
  f.updated = now;
  return branch;
}

/** `chat`, `chat-branch-2` → `chat`: branches of branches keep numbering the same family. */
export function familySlug(path: string): string {
  const stem = (path.split("/").pop() ?? path).replace(/\.md$/i, "");
  return stem.replace(/-branch-\d+$/, "");
}

/** The next free `<slug>-branch-<n>` among the paths in the parent's folder. */
export function branchSlug(parentPath: string, existingPaths: string[]): string {
  const slug = familySlug(parentPath);
  const folder = parentPath.includes("/")
    ? parentPath.slice(0, parentPath.lastIndexOf("/") + 1)
    : "";
  const used = new Set<number>();
  const pattern = new RegExp(
    `^${slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-branch-(\\d+)\\.md$`,
    "i",
  );
  for (const p of existingPaths) {
    if (!p.startsWith(folder)) continue;
    const m = pattern.exec(p.slice(folder.length));
    if (m) used.add(Number(m[1]));
  }
  let n = 1;
  while (used.has(n)) n++;
  return `${slug}-branch-${n}`;
}

/**
 * A chat read from a version 0 file has no ids yet (the file's id exists only in memory, its
 * messages have none). Branches point at ids, so such a chat is saved with them first.
 */
export async function ensureIds(open: OpenChat): Promise<OpenChat> {
  const chat = open.chat;
  if (chat.frontmatter.fields.id && chat.body.messages.every((m) => m.meta?.id)) return open;
  chat.frontmatter.fields.id ??= crypto.randomUUID();
  for (const m of chat.body.messages) {
    if (!m.meta?.id) m.meta = { ...m.meta, id: newMessageId() };
  }
  if (chat.version < 1) chat.frontmatter.fields.chatFormat = 1;
  return saveChatFile(open);
}

/** Create the branch file next to the parent (giving the parent ids first, if needed). */
export async function createBranchFile(
  parent: OpenChat,
  op: BranchOp,
  existingPaths: string[],
): Promise<{ parent: OpenChat; branch: OpenChat }> {
  const saved = await ensureIds(parent);
  const chat = buildBranch(saved.chat, op);
  const folder = saved.ref.path.includes("/")
    ? saved.ref.path.slice(0, saved.ref.path.lastIndexOf("/"))
    : "";
  const text = serializeChat(chat);
  const path = await createChat(
    saved.ref.libraryId,
    folder,
    branchSlug(saved.ref.path, existingPaths),
    text,
  );
  const file = await readChat(saved.ref.libraryId, path);
  return {
    parent: saved,
    branch: {
      ref: { libraryId: saved.ref.libraryId, path },
      chat: parseChat(file.text).chat,
      warnings: [],
      modifiedMs: file.modifiedMs,
      version: file.version,
      baseText: file.text,
    },
  };
}

export interface ThreadMember {
  key: string;
  /** Message ids in order. */
  ids: string[];
  /** Creation time, so the switcher's order doesn't change as chats get new messages. */
  created: number;
}

export interface BranchPoint {
  /** Index of the first message that differs between the chats offered here. */
  index: number;
  /** Chats that share every message before `index` and have their own message at `index`, oldest first. */
  options: string[];
  /** Position of the current chat in `options`. */
  current: number;
}

/**
 * Where the current chat could switch to another chat of its thread: at every message index
 * where some other chat shares all earlier messages but continues differently.
 */
export function branchPoints(current: ThreadMember, others: ThreadMember[]): BranchPoint[] {
  const byIndex = new Map<number, ThreadMember[]>();
  for (const o of others) {
    if (o.key === current.key) continue;
    let shared = 0;
    while (
      shared < current.ids.length &&
      shared < o.ids.length &&
      current.ids[shared] === o.ids[shared]
    )
      shared++;
    // Diverges only if both continue past the shared part (a chat that is just shorter or
    // longer, with nothing different, isn't a branch at this point).
    if (shared >= current.ids.length || shared >= o.ids.length) continue;
    const list = byIndex.get(shared) ?? [];
    list.push(o);
    byIndex.set(shared, list);
  }
  return [...byIndex.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, list]) => {
      const all = [...list, current].sort(
        (a, b) => a.created - b.created || a.key.localeCompare(b.key),
      );
      return {
        index,
        options: all.map((m) => m.key),
        current: all.findIndex((m) => m.key === current.key),
      };
    });
}
