// Chat files as the app sees them: read and written through the Rust commands (which enforce
// the path guard), parsed and serialized with the shared chat-format package.
import {
  newChat,
  parseChat,
  serializeChat,
  type Chat,
  type ChatWarning,
} from "@local-chat/chat-format";
import { createChat, moveChat, readChat, renameChat, trashChat, writeChat } from "./backend";

export interface ChatRef {
  libraryId: string;
  /** Path relative to the library root. */
  path: string;
}

export interface OpenChat {
  ref: ChatRef;
  chat: Chat;
  warnings: ChatWarning[];
  modifiedMs: number | null;
}

/** Sidebar and route key: "<library id>/<path>". */
export function keyOf(ref: ChatRef): string {
  return `${ref.libraryId}/${ref.path}`;
}

export function refFromKey(key: string): ChatRef | null {
  const slash = key.indexOf("/");
  if (slash <= 0 || slash === key.length - 1) return null;
  return { libraryId: key.slice(0, slash), path: key.slice(slash + 1) };
}

/** The plugin's file-name rule (ChatHistory.slugify): kebab-case, at most 80 characters. */
export function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80)
    .replace(/-$/, "");
  return slug || "untitled-chat";
}

/** A title from the first message: its first 8 words, like the plugin's fallback. */
export function titleFromMessage(text: string): string {
  const words = text.trim().split(/\s+/).slice(0, 8).join(" ");
  return (words.length > 80 ? words.slice(0, 80).trimEnd() : words) || "New chat";
}

/** A message id: `m_` plus 8 base-36 characters (chat-format.md §3.2). */
export function newMessageId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return "m_" + Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

const nowIso = () => new Date().toISOString();

/** Create a chat file in a library. With `firstMessage`, the chat starts with that user message. */
export async function createChatFile(
  libraryId: string,
  options: { title?: string; firstMessage?: string; folder?: string } = {},
): Promise<OpenChat> {
  const title =
    options.title ?? (options.firstMessage ? titleFromMessage(options.firstMessage) : "New chat");
  const time = nowIso();
  const chat = newChat({
    title,
    created: time,
    updated: time,
    model: "",
    provider: "",
    tags: ["llm-chats"],
    id: crypto.randomUUID(),
    permissionMode: "manual",
  });
  if (options.firstMessage !== undefined) {
    chat.body.messages.push({
      role: "user",
      meta: { id: newMessageId(), time },
      text: options.firstMessage,
    });
  }
  const path = await createChat(
    libraryId,
    options.folder ?? "",
    slugify(title),
    serializeChat(chat),
  );
  return { ref: { libraryId, path }, chat, warnings: [], modifiedMs: null };
}

export async function openChatFile(ref: ChatRef): Promise<OpenChat> {
  const file = await readChat(ref.libraryId, ref.path);
  const { chat, warnings } = parseChat(file.text);
  return { ref, chat, warnings, modifiedMs: file.modifiedMs };
}

/** Write the chat back, bumping `updated`. Unchanged parts stay byte for byte. */
export async function saveChatFile(open: OpenChat): Promise<OpenChat> {
  open.chat.frontmatter.fields.updated = nowIso();
  const outcome = await writeChat(open.ref.libraryId, open.ref.path, serializeChat(open.chat));
  // Merging on conflict arrives in task 3.3b; until then a plain write is unconditional.
  if (outcome.status !== "written")
    throw new Error("The chat changed on disk; reopen it before saving");
  return { ...open, modifiedMs: outcome.modifiedMs };
}

export async function appendUserMessage(open: OpenChat, text: string): Promise<OpenChat> {
  open.chat.body.messages.push({
    role: "user",
    meta: { id: newMessageId(), time: nowIso() },
    text,
  });
  return saveChatFile(open);
}

/** Change the title and rename the file to match. */
export async function renameChatFile(open: OpenChat, title: string): Promise<OpenChat> {
  const clean = title.trim();
  if (!clean) throw new Error("A chat needs a title");
  open.chat.frontmatter.fields.title = clean;
  const saved = await saveChatFile(open);
  const path = await renameChat(open.ref.libraryId, open.ref.path, slugify(clean));
  return { ...saved, ref: { ...open.ref, path } };
}

/** Move to the root of another library (or another folder in the same one). */
export async function moveChatFile(
  open: OpenChat,
  toLibraryId: string,
  toFolder = "",
): Promise<OpenChat> {
  const id = open.chat.frontmatter.fields.id ?? null;
  const path = await moveChat(open.ref.libraryId, open.ref.path, toLibraryId, toFolder, id);
  return { ...open, ref: { libraryId: toLibraryId, path } };
}

/**
 * Move the chat to its library's `.trash` folder. Its attachments go too unless other chats in
 * the thread still link to them (chat-format.md §5).
 */
export async function deleteChatFile(open: OpenChat, attachmentsShared: boolean): Promise<string> {
  const id = open.chat.frontmatter.fields.id ?? null;
  return trashChat(open.ref.libraryId, open.ref.path, id, !attachmentsShared);
}
