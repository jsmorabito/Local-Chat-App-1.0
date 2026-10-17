// Streams an assistant reply into a chat file (build plan task 3.4). The reply is saved while
// it arrives (merge-safe saves, so outside edits survive), marked `status: streaming` until it
// ends; if the app crashes mid-reply, the file keeps the partial text with that status and the
// chat shows it as interrupted (chat-format.md §3.2).
import type { Chat } from "@local-chat/chat-format";
import {
  ProviderError,
  redactRequest,
  type ChatMessage,
  type Provider,
  type RedactionOptions,
  type SecretCategory,
} from "@local-chat/providers";
import { buildProviderMessages, type AttachmentLoader } from "./attachmentContent";
import { readAttachment } from "./backend";
import { newMessageId, saveChatFile, type OpenChat } from "./chats";
import { messageText } from "./messageParts";

export interface ReplyTarget {
  provider: Provider;
  /** Provider id as configured (recorded on the message, chat-format.md §2.3). */
  providerId: string;
  model: string;
}

export interface StreamOptions {
  signal?: AbortSignal;
  /** Used when the chat has no system prompt of its own. */
  defaultSystemPrompt?: string | null;
  redaction?: RedactionOptions;
  /** Called after every change (text arriving, saves). */
  onUpdate?: (open: OpenChat) => void;
  saveEveryMs?: number;
  /** Reads an attachment for sending; defaults to the Rust command. */
  loadAttachment?: AttachmentLoader;
  /** Secrets hidden from the model in this request, per category, with the reply's id. */
  onRedacted?: (counts: Partial<Record<SecretCategory, number>>, replyId: string) => void;
  /** Attachments the model won't see (no image support, too large, unreadable). */
  onNotice?: (notices: string[]) => void;
}

/** The conversation to send: completed messages only (stopped, failed or interrupted replies are left out). */
export function toProviderMessages(chat: Chat): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of chat.body.messages) {
    const status = m.meta?.status ?? "complete";
    if (m.role === "assistant" && status !== "complete") continue;
    const text = messageText(m);
    if (text.trim() === "") continue;
    out.push({ role: m.role, content: [{ type: "text", text }] });
  }
  return out;
}

const nowIso = () => new Date().toISOString();

export async function streamReply(
  open: OpenChat,
  target: ReplyTarget,
  options: StreamOptions = {},
): Promise<OpenChat> {
  const fields = open.chat.frontmatter.fields;
  const system = fields.systemPrompt ?? options.defaultSystemPrompt ?? undefined;
  const ref = open.ref;
  const built = await buildProviderMessages(open.chat, {
    images: target.provider.capabilities(target.model).images,
    model: target.model,
    load:
      options.loadAttachment ??
      ((link, folderId) => readAttachment(ref.libraryId, ref.path, folderId, link)),
  });
  if (built.notices.length > 0) options.onNotice?.(built.notices);
  const { request, redactor } = redactRequest(
    { model: target.model, messages: built.messages, ...(system ? { system } : {}) },
    options.redaction,
  );

  const id = newMessageId();
  open.chat.body.messages.push({
    role: "assistant",
    modelLabel: target.model,
    meta: {
      id,
      time: nowIso(),
      model: target.model,
      provider: target.providerId,
      status: "streaming",
    },
    text: "",
  });
  if (redactor.findings.length > 0) {
    const counts = Object.fromEntries(
      Object.entries(redactor.counts()).filter(([, n]) => n > 0),
    ) as Partial<Record<SecretCategory, number>>;
    options.onRedacted?.(counts, id);
  }
  fields.model = target.model;
  fields.provider = target.providerId;
  open = await saveChatFile(open);
  options.onUpdate?.(open);

  const reply = (o: OpenChat) => o.chat.body.messages.find((m) => m.meta?.id === id);
  let text = "";
  let status: "complete" | "cancelled" | "error" = "complete";
  let error: string | undefined;
  let lastSave = Date.now();
  const every = options.saveEveryMs ?? 750;

  try {
    for await (const event of target.provider.stream({
      ...request,
      ...(options.signal ? { signal: options.signal } : {}),
    })) {
      if (event.type === "text") {
        text += event.text;
        const m = reply(open);
        if (m) m.text = text;
        options.onUpdate?.(open);
        if (Date.now() - lastSave >= every) {
          open = await saveChatFile(open);
          const saved = reply(open);
          if (saved) saved.text = text;
          lastSave = Date.now();
        }
      } else if (event.type === "done") {
        if (event.stopReason === "cancelled") status = "cancelled";
        else if (event.stopReason === "refusal") {
          status = "error";
          error = "The model declined to answer.";
        }
      }
    }
  } catch (e) {
    if (options.signal?.aborted) status = "cancelled";
    else {
      status = "error";
      error = e instanceof ProviderError ? e.message : String(e);
    }
  }

  const m = reply(open);
  if (m) {
    m.text = text;
    m.meta = { ...m.meta, status, ...(error ? { error } : {}) };
  }
  open = await saveChatFile(open);
  options.onUpdate?.(open);
  return open;
}
