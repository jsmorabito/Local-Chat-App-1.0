// Turns a chat into the messages sent to a provider, attachments included (task 4.3b). Images go
// only to models that take images; text files are sent as text; anything else is left out, and
// each case the model won't see is reported so the chat can say so.
import type { Chat, Part } from "@local-chat/chat-format";
import type { ChatMessage, ContentBlock } from "@local-chat/providers";
import type { AttachmentData } from "./backend";
import { attachmentsFolderId, messageAttachments, messageText } from "./messageParts";
import { resultForModel } from "./tools";

/** Largest image sent (the strictest common provider limit is 5 MB). */
export const MAX_IMAGE_SEND_BYTES = 5 * 1024 * 1024;
/** Largest text file inlined into a message. */
export const MAX_TEXT_SEND_BYTES = 256 * 1024;

const SENDABLE_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function isTextType(type: string): boolean {
  return (
    type.startsWith("text/") ||
    type === "application/json" ||
    type === "application/xml" ||
    type === "image/svg+xml"
  );
}

export type AttachmentLoader = (link: string, folderId: string) => Promise<AttachmentData>;

export interface BuildResult {
  messages: ChatMessage[];
  /** For each message, the index of the chat message (in `chat.body.messages`) it came from. */
  owners: number[];
  /** One line per attachment the model didn't get, and why. */
  notices: string[];
}

function decodeText(base64: string): string {
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/** The conversation to send: completed messages only, with their attachments. */
export async function buildProviderMessages(
  chat: Chat,
  options: { images: boolean; model: string; load: AttachmentLoader },
): Promise<BuildResult> {
  const messages: ChatMessage[] = [];
  const owners: number[] = [];
  const notices: string[] = [];
  const folderId = attachmentsFolderId(chat);
  for (const [index, m] of chat.body.messages.entries()) {
    const status = m.meta?.status ?? "complete";
    if (m.role === "assistant" && status !== "complete") continue;
    if (m.role === "assistant" && m.parts?.some((p) => p.type === "tool")) {
      const turn = expandToolTurn(m.parts);
      messages.push(...turn);
      owners.push(...turn.map(() => index));
      continue;
    }
    const content: ContentBlock[] = [];
    const text = messageText(m);
    if (text.trim()) content.push({ type: "text", text });
    if (m.role === "user") {
      for (const item of messageAttachments(m)) {
        const name = item.meta.name ?? item.label;
        const type = item.meta.type ?? "application/octet-stream";
        const size = item.meta.size ?? 0;
        const image = SENDABLE_IMAGES.has(type);
        if (image && !options.images) {
          notices.push(`${options.model} can't take images, so “${name}” wasn't sent.`);
          continue;
        }
        if (!image && !isTextType(type)) {
          notices.push(`“${name}” (${type}) can't be sent to a model yet, so it was left out.`);
          continue;
        }
        const limit = image ? MAX_IMAGE_SEND_BYTES : MAX_TEXT_SEND_BYTES;
        if (size > limit) {
          notices.push(`“${name}” is too large to send (over ${Math.round(limit / 1024)} KB).`);
          continue;
        }
        if (!folderId) {
          notices.push(`“${name}” wasn't sent: this chat has no id to find its attachments.`);
          continue;
        }
        let data: AttachmentData;
        try {
          data = await options.load(item.href, folderId);
        } catch (e) {
          notices.push(`“${name}” couldn't be read, so it wasn't sent: ${String(e)}`);
          continue;
        }
        // Trust what the file is now, not what the callout says.
        if (image && SENDABLE_IMAGES.has(data.type) && data.size <= MAX_IMAGE_SEND_BYTES) {
          content.push({ type: "image", mediaType: data.type, data: data.base64 });
        } else if (!image && data.size <= MAX_TEXT_SEND_BYTES) {
          content.push({
            type: "text",
            text: `Attached file “${name}”:\n\n\`\`\`\n${decodeText(data.base64)}\n\`\`\``,
          });
        } else {
          notices.push(`“${name}” changed on disk and can't be sent as it is now.`);
        }
      }
    }
    if (content.length > 0) {
      messages.push({ role: m.role, content });
      owners.push(index);
    }
  }
  return { messages, owners, notices: [...new Set(notices)] };
}

/**
 * An assistant message with `[!tool]` parts is one whole turn of the tool loop: text, calls,
 * their results, more text. Sent back, it becomes the provider's native sequence (§3.3):
 * assistant (text + calls), user (results), assistant (text + calls), …
 */
export function expandToolTurn(parts: Part[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  let assistant: ContentBlock[] = [];
  let results: ContentBlock[] = [];
  const flush = () => {
    if (assistant.length > 0) out.push({ role: "assistant", content: assistant });
    if (results.length > 0) out.push({ role: "user", content: results });
    assistant = [];
    results = [];
  };
  for (const p of parts) {
    if (p.type === "text") {
      if (!p.text.trim()) continue;
      // Text after results starts the model's next step.
      if (results.length > 0) flush();
      assistant.push({ type: "text", text: p.text });
    } else if (p.type === "tool") {
      const id = p.meta.id ?? `call_${out.length}_${assistant.length}`;
      const signature = typeof p.meta.signature === "string" ? p.meta.signature : undefined;
      assistant.push({
        type: "tool_call",
        id,
        name: p.name,
        input: p.input ?? {},
        ...(signature ? { signature } : {}),
      });
      const r = resultForModel(p);
      results.push({
        type: "tool_result",
        callId: id,
        content: r.content,
        ...(r.isError ? { isError: true } : {}),
      });
    }
  }
  flush();
  return out;
}
