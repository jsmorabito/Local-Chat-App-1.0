// Reading and writing a message's parts (chat-format.md §3.3, §5): its text without the
// `[!tool]` / `[!attachment]` callouts, and its attachments.
import type { Attachment, Chat, Message } from "@local-chat/chat-format";
import type { AttachmentInfo } from "./backend";

/**
 * The message's own text, without callouts. `text` is used unless the message has callouts:
 * a reply streaming in updates `text`, and its parsed `parts` would be out of date.
 */
export function messageText(m: Message): string {
  if (!m.parts?.some((p) => p.type !== "text")) return m.text;
  return m.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("\n\n")
    .trim();
}

export function messageAttachments(m: Message): Attachment[] {
  return (m.parts ?? []).flatMap((p) => (p.type === "attachments" ? p.items : []));
}

/** The callout entry for a stored attachment: images embed, other files link. */
export function attachmentItem(info: AttachmentInfo): Attachment {
  return {
    meta: { name: info.name, type: info.type, size: info.size },
    label: info.name,
    href: info.link,
    embed: info.type.startsWith("image/"),
  };
}

/** Text first, then the attachment callout, as in chat-format.md example 2. */
export function userMessageParts(text: string, attachments: AttachmentInfo[]): Message["parts"] {
  const parts: NonNullable<Message["parts"]> = [];
  if (text.trim()) parts.push({ type: "text", text });
  if (attachments.length > 0)
    parts.push({ type: "attachments", items: attachments.map(attachmentItem) });
  return parts;
}

/** The id of the folder a chat's attachments live in: a branch shares its root's (§5). */
export function attachmentsFolderId(chat: Chat): string | null {
  const fields = chat.frontmatter.fields;
  return fields.branch?.root ?? fields.id ?? null;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
