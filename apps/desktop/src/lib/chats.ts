// Chat files as the app sees them: read and written through the Rust commands (which enforce
// the path guard), parsed and serialized with the shared chat-format package.
import {
  newChat,
  parseChat,
  serializeChat,
  type Chat,
  type ChatWarning,
} from "@local-chat/chat-format";
import {
  createChat,
  moveChat,
  readChat,
  renameChat,
  trashChat,
  writeChat,
  type AttachmentInfo,
} from "./backend";
import { mergeChats } from "./merge";
import { userMessageParts } from "./messageParts";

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
  /** Version token of the file as last read or written; saves are conditional on it. */
  version: string;
  /** The file's text as last read or written: the base for merging outside edits. */
  baseText: string;
  /** Set by a save that had to merge, keep a conflict copy, or recreate the file. */
  notice?: string;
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
  options: {
    title?: string;
    firstMessage?: string;
    folder?: string;
    systemPrompt?: string;
    /** The chat's permission mode; Manual unless given (never Bypass or Auto, D5). */
    permissionMode?: string;
    /** Tags added after the plugin's own `llm-chats`. */
    tags?: string[];
    /** The app's folders this chat's tools may use; absent means every folder. */
    folders?: string[];
    /** Makes it a coding chat that works in this code folder. */
    codeFolder?: string;
    /** The project it belongs to (chat-format.md §7): its id, and its name for the plugin. */
    project?: { id: string; name: string };
    /** The provider (its id) and model the chat starts with, so the file says so from the start. */
    provider?: string;
    model?: string;
  } = {},
): Promise<OpenChat> {
  const title =
    options.title ?? (options.firstMessage ? titleFromMessage(options.firstMessage) : "New chat");
  const time = nowIso();
  const chat = newChat({
    title,
    created: time,
    updated: time,
    model: options.model ?? "",
    provider: options.provider ?? "",
    tags: ["llm-chats", ...(options.tags ?? [])],
    id: crypto.randomUUID(),
    // Only modes a file may start in (D5): never Bypass or Auto, and nothing unknown.
    permissionMode:
      options.permissionMode && ["manual", "accept-edits", "plan"].includes(options.permissionMode)
        ? options.permissionMode
        : "manual",
  });
  if (options.systemPrompt) chat.frontmatter.fields.systemPrompt = options.systemPrompt;
  if (options.folders) chat.frontmatter.fields.folders = [...options.folders];
  // An empty id still makes it a coding chat, one with no folder. Leaving it out would give the
  // chat your note folders.
  if (options.codeFolder !== undefined) chat.frontmatter.fields.codeFolder = options.codeFolder;
  if (options.project) {
    chat.frontmatter.fields.projectId = options.project.id;
    chat.frontmatter.fields.project = options.project.name;
  }
  if (options.firstMessage !== undefined) {
    chat.body.messages.push({
      role: "user",
      meta: { id: newMessageId(), time },
      text: options.firstMessage,
    });
  }
  const text = serializeChat(chat);
  const path = await createChat(libraryId, options.folder ?? "", slugify(title), text);
  const file = await readChat(libraryId, path);
  return {
    ref: { libraryId, path },
    chat,
    warnings: [],
    modifiedMs: file.modifiedMs,
    version: file.version,
    baseText: file.text,
  };
}

export async function openChatFile(ref: ChatRef): Promise<OpenChat> {
  const file = await readChat(ref.libraryId, ref.path);
  const { chat, warnings } = parseChat(file.text);
  return {
    ref,
    chat,
    warnings,
    modifiedMs: file.modifiedMs,
    version: file.version,
    baseText: file.text,
  };
}

const MAX_SAVE_ATTEMPTS = 3;

function folderOf(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}

/**
 * Write the chat back, bumping `updated`. The write only happens if the file is still the
 * version this chat was read from; if it changed on disk (Obsidian, the plugin, a sync tool),
 * the two versions are merged and the save is retried. When both sides changed the same thing,
 * the disk version wins in the file and this version is also saved as a conflict copy, so
 * nothing is lost. A file deleted elsewhere is saved again as a new file.
 */
export async function saveChatFile(open: OpenChat, touch = true): Promise<OpenChat> {
  // `touch: false` is for changes that aren't the conversation (a pin, an archive tag), so the
  // chat keeps its place in the list by when it was last written to.
  if (touch) open.chat.frontmatter.fields.updated = nowIso();
  let chat = open.chat;
  let expected = open.version;
  let base = open.baseText;
  let notice: string | undefined;

  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    const text = serializeChat(chat);
    const outcome = await writeChat(open.ref.libraryId, open.ref.path, text, expected);
    if (outcome.status === "written") {
      const saved: OpenChat = {
        ...open,
        chat: parseChat(text).chat,
        modifiedMs: outcome.modifiedMs,
        version: outcome.version,
        baseText: text,
      };
      if (notice) saved.notice = notice;
      else delete saved.notice;
      return saved;
    }
    if (!outcome.current) {
      // Deleted or moved away elsewhere: save this version as a new file rather than lose it.
      const slug = slugify(chat.frontmatter.fields.title ?? "untitled-chat");
      const path = await createChat(open.ref.libraryId, folderOf(open.ref.path), slug, text);
      const file = await readChat(open.ref.libraryId, path);
      return {
        ...open,
        ref: { ...open.ref, path },
        chat: parseChat(text).chat,
        modifiedMs: file.modifiedMs,
        version: file.version,
        baseText: file.text,
        notice:
          "This chat was deleted or moved outside Interfacer, so it was saved again as a new file.",
      };
    }
    const theirs = parseChat(outcome.current.text).chat;
    const { merged, conflicts } = mergeChats(parseChat(base).chat, chat, theirs);
    if (conflicts.length > 0) {
      const copy = parseChat(serializeChat(chat)).chat;
      const title = `${chat.frontmatter.fields.title ?? "Chat"} (conflict copy)`;
      copy.frontmatter.fields.title = title;
      copy.frontmatter.fields.id = crypto.randomUUID();
      delete copy.frontmatter.fields.branch;
      const copyPath = await createChat(
        open.ref.libraryId,
        folderOf(open.ref.path),
        slugify(title),
        serializeChat(copy),
      );
      notice = `This chat also changed outside Interfacer (${conflicts.join("; ")}). Your version was saved as ${copyPath}.`;
    } else {
      notice = "Merged with changes made outside Interfacer.";
    }
    chat = merged;
    expected = outcome.current.version;
    base = outcome.current.text;
  }
  throw new Error("The chat kept changing on disk while saving; try again in a moment");
}

export async function appendUserMessage(
  open: OpenChat,
  text: string,
  attachments: AttachmentInfo[] = [],
): Promise<OpenChat> {
  open.chat.body.messages.push({
    role: "user",
    meta: { id: newMessageId(), time: nowIso() },
    text,
    ...(attachments.length > 0 ? { parts: userMessageParts(text, attachments) } : {}),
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
