// Streams an assistant reply into a chat file (build plan task 3.4). The reply is saved while
// it arrives (merge-safe saves, so outside edits survive), marked `status: streaming` until it
// ends; if the app crashes mid-reply, the file keeps the partial text with that status and the
// chat shows it as interrupted (chat-format.md §3.2).
import { capToolResult, type Chat, type Part, type ToolPart } from "@local-chat/chat-format";
import {
  ProviderError,
  redactRequest,
  redactText,
  type ToolCallBlock,
  type ToolResultBlock,
  type ChatMessage,
  type Provider,
  type RedactionOptions,
  type SecretCategory,
} from "@local-chat/providers";
import { buildProviderMessages, type AttachmentLoader } from "./attachmentContent";
import { readAttachment } from "./backend";
import { newMessageId, saveChatFile, type OpenChat } from "./chats";
import { messageText } from "./messageParts";
import { hasTextToolCall, TEXT_TOOL_CALL_ERROR } from "./textToolCall";
import { combineSystem } from "./projectContext";
import { QUICK_LIMITS, clearOldToolResults, windowConversation } from "./contextWindow";
import { isLongRunning } from "./quickThread";
import { contextErrorMessage } from "./toolPolicy";
import { FOLD_AT_LEAST, foldSummary, summaryBlock } from "./rollingSummary";
import {
  withToolNote,
  DEFAULT_MAX_TOOL_STEPS,
  resultForModel,
  type ResultScreen,
  type ToolHost,
  type ToolOutcome,
} from "./tools";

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
  /** Tools offered to the model; without a host, none are. */
  tools?: ToolHost;
  /**
   * Auto's prompt-injection screen (task 7.3): every result with text goes through it before
   * the model sees it. A flagged result reaches the model only if the user allows it, and the
   * rest of the reply runs as Manual.
   */
  screen?: ResultScreen;
  /** Too many reviewer denials switched the chat from Auto to Manual (task 7.4). */
  onFallback?: () => void;
  /** Most model ↔ tool round trips in one reply (default 25). */
  maxToolSteps?: number;
  /** Attachments the model won't see (no image support, too large, unreadable). */
  onNotice?: (notices: string[]) => void;
  /**
   * The chat's project's instructions and reference files (task 8.2a), read when the reply
   * starts and placed before the chat's own system prompt.
   */
  projectContext?: () => Promise<{ text: string; notices: string[] }>;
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
  const project = options.projectContext ? await options.projectContext() : null;
  let system = combineSystem(
    project?.text ?? "",
    fields.systemPrompt ?? options.defaultSystemPrompt ?? undefined,
  );
  const ref = open.ref;
  const built = await buildProviderMessages(open.chat, {
    images: target.provider.capabilities(target.model).images,
    model: target.model,
    load:
      options.loadAttachment ??
      ((link, folderId) => readAttachment(ref.libraryId, ref.path, folderId, link)),
  });
  // Long-running threads (the quick chat's and sidebar channels) keep every message in the file
  // but send only the newest ones; the model is told, and where the rest is, so it can look
  // things up.
  if (isLongRunning(fields.tags)) {
    // Old tool results go first, so fewer messages have to be dropped.
    const trimmed = clearOldToolResults(built.messages, QUICK_LIMITS);
    const windowed = windowConversation(trimmed.messages, QUICK_LIMITS);
    const notes: string[] = [];
    if (trimmed.cleared > 0) {
      notes.push(
        `${trimmed.cleared} older tool results were cleared to save space and show a short note instead. If you need one again, run the tool again or look in the chat file.`,
      );
    }
    if (windowed.dropped > 0) {
      // The messages that fell out since the summary was last written are folded into it, once
      // enough have; until then the earlier summary stands. The next save writes it to the file.
      const chat = open.chat.body.messages;
      const firstKept = built.owners[windowed.dropped];
      const lastDropped = firstKept === undefined ? undefined : chat[firstKept - 1]?.meta?.id;
      const through = fields.summaryThrough
        ? chat.findIndex((m) => m.meta?.id === fields.summaryThrough) + 1
        : 0;
      const toFold = trimmed.messages.filter(
        (_, i) => built.owners[i]! >= through && built.owners[i]! < (firstKept ?? 0),
      );
      if (
        lastDropped &&
        toFold.length >= (fields.summary ? FOLD_AT_LEAST : 1) &&
        (firstKept ?? 0) > through
      ) {
        const { request: folded } = redactRequest(
          { model: target.model, messages: toFold },
          options.redaction,
        );
        const next = await foldSummary(
          target.provider,
          target.model,
          fields.summary ?? "",
          folded.messages,
          options.signal,
        );
        if (next) {
          fields.summary = next;
          fields.summaryThrough = lastDropped;
        }
      }
      if (fields.summary) notes.push(summaryBlock(fields.summary));
      notes.push(
        `This is a long conversation: the ${windowed.dropped} oldest messages are not shown here. They are saved in the chat file "${ref.path}" in the user's library, which you can search with search_notes or open with read_note.`,
      );
    }
    if (trimmed.cleared > 0 || windowed.dropped > 0) {
      built.messages = windowed.messages;
      const note = notes.join("\n\n");
      system = system ? `${system}\n\n${note}` : note;
    }
  }
  const notices = [...(project?.notices ?? []), ...built.notices];
  if (notices.length > 0) options.onNotice?.(notices);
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
  // The reply as it grows: text and, once the model uses tools, `[!tool]` parts in order.
  const segments: Part[] = [];
  const replyText = () =>
    segments
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join("\n\n");
  const toolParts = () => segments.filter((p): p is ToolPart => p.type === "tool");
  const appendText = (t: string) => {
    const last = segments.at(-1);
    if (last?.type === "text") last.text += t;
    else segments.push({ type: "text", text: t });
  };
  /** Copy the reply onto the message (saves re-parse the chat, so this runs after each). */
  const apply = (o: OpenChat) => {
    const m = reply(o);
    if (!m) return;
    m.text = replyText();
    if (toolParts().length > 0) {
      m.parts = structuredClone(segments);
      // The version 0 summary, so the old plugin can still show which tools ran (§3.3).
      m.toolSummary = toolParts().map((t) => ({
        name: t.name,
        input: t.input && typeof t.input === "object" ? (t.input as Record<string, unknown>) : {},
      }));
    }
  };
  let lastSave = Date.now();
  const every = options.saveEveryMs ?? 750;
  const save = async () => {
    apply(open);
    open = await saveChatFile(open);
    apply(open);
    lastSave = Date.now();
  };

  let status: "complete" | "cancelled" | "error" = "complete";
  let error: string | undefined;
  const host = options.tools;
  let tools = host ? await host.definitions() : [];
  const maxSteps = options.maxToolSteps ?? DEFAULT_MAX_TOOL_STEPS;
  const conversation = [...request.messages];
  const aborted = () => options.signal?.aborted === true;

  try {
    for (let step = 0; ; step++) {
      if (step > 0 && host?.dynamic) tools = await host.definitions();
      let stepText = "";
      const calls: ToolCallBlock[] = [];
      let stopReason: string | undefined;
      for await (const event of target.provider.stream({
        ...request,
        messages: conversation,
        ...(tools.length > 0 ? { tools, system: withToolNote(request.system) } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      })) {
        if (event.type === "text") {
          stepText += event.text;
          appendText(event.text);
          apply(open);
          options.onUpdate?.(open);
          if (Date.now() - lastSave >= every) await save();
        } else if (event.type === "tool_call") {
          calls.push({ ...event, type: "tool_call" });
        } else if (event.type === "tool_started") {
          // A tool the provider runs itself (Claude Code, through the permission gate): shown
          // as it starts and as it finishes, never run here. Told twice, it is still one call.
          if (segments.some((p) => p.type === "tool" && p.meta.id === event.id)) continue;
          segments.push({
            type: "tool",
            name: event.name,
            meta: { id: event.id, status: "pending", time: nowIso() },
            input: event.input,
          });
          options.onUpdate?.(open);
          await save();
        } else if (event.type === "tool_finished") {
          const at = segments.findIndex((p) => p.type === "tool" && p.meta.id === event.id);
          const started = segments[at];
          // Only a call that is still pending finishes; a repeated report changes nothing.
          if (started?.type === "tool" && started.meta.status === "pending") {
            segments[at] = capToolResult({
              ...started,
              meta: {
                ...started.meta,
                status: event.status,
                ended: nowIso(),
                ...(event.reason ? { reason: event.reason } : {}),
              },
              ...(event.result !== undefined
                ? { result: redactText(event.result, options.redaction).text }
                : {}),
            });
          }
          options.onUpdate?.(open);
          await save();
        } else if (event.type === "done") {
          stopReason = event.stopReason;
        }
      }
      if (stopReason === "cancelled") {
        status = "cancelled";
        break;
      }
      if (stopReason === "refusal") {
        status = "error";
        error = "The model declined to answer.";
        break;
      }
      if (stopReason !== "tool_calls" || calls.length === 0 || !host) break;

      conversation.push({
        role: "assistant",
        content: [...(stepText ? [{ type: "text" as const, text: stepText }] : []), ...calls],
      });
      const results: ToolResultBlock[] = [];
      for (const call of calls) {
        const part: ToolPart = {
          type: "tool",
          name: call.name,
          meta: {
            id: call.id,
            status: "pending",
            time: nowIso(),
            ...(call.signature ? { signature: call.signature } : {}),
          },
          input: call.input,
        };
        segments.push(part);
        options.onUpdate?.(open);
        await save();
        let outcome: ToolOutcome;
        if (aborted()) outcome = { status: "cancelled" };
        else if (call.invalidInput !== undefined)
          outcome = {
            status: "error",
            result: `The tool input wasn't valid JSON, so the tool wasn't run: ${call.invalidInput}`,
          };
        else {
          try {
            outcome = await host.execute(
              { id: call.id, name: call.name, input: call.input },
              options.signal,
            );
          } catch (e) {
            outcome = { status: "error", result: String(e) };
          }
          if (aborted()) outcome = { status: "cancelled" };
        }
        // Results are stored and sent after redaction (chat-format.md §4).
        let done: ToolPart = capToolResult({
          ...part,
          meta: {
            ...part.meta,
            status: outcome.status,
            ended: nowIso(),
            ...(outcome.reason ? { reason: outcome.reason } : {}),
            ...(outcome.server ? { server: outcome.server } : {}),
            ...(outcome.review ? { review: outcome.review } : {}),
          },
          ...(outcome.result !== undefined &&
          (outcome.status === "ok" || outcome.status === "error")
            ? { result: redactText(outcome.result, options.redaction).text }
            : {}),
        });
        if (outcome.fallback) {
          // Rust already decides the rest as Manual; say so, and stop screening as Auto.
          host.restrict?.();
          options.onFallback?.();
        }
        const at = segments.indexOf(part);
        segments[at] = done;
        if (options.screen && done.result !== undefined && !aborted()) {
          // Any result text is screened, a failed program's output too. Saved first, so the
          // user can read what's being checked.
          options.onUpdate?.(open);
          await save();
          let verdict;
          try {
            verdict = await options.screen(
              { name: call.name, result: done.result },
              options.signal,
            );
          } catch {
            verdict = { flagged: "The result couldn't be checked", allowed: false };
          }
          if (verdict) {
            const allowed = verdict.allowed && !aborted();
            done = {
              ...done,
              meta: {
                ...done.meta,
                flagged: verdict.flagged,
                ...(allowed ? {} : { withheld: true }),
              },
            };
            segments[at] = done;
            host.restrict?.();
          }
        }
        const forModel = resultForModel(done);
        results.push({ type: "tool_result", callId: call.id, ...forModel });
        options.onUpdate?.(open);
        await save();
      }
      conversation.push({ role: "user", content: results });
      if (aborted()) {
        status = "cancelled";
        break;
      }
      if (step + 1 >= maxSteps) {
        options.onNotice?.([
          `The reply stopped after ${maxSteps} tool steps. Send a message to let it continue.`,
        ]);
        break;
      }
    }
  } catch (e) {
    if (aborted()) status = "cancelled";
    else {
      status = "error";
      error =
        contextErrorMessage(e, tools.length) ??
        (e instanceof ProviderError ? e.message : String(e));
    }
  }

  // A call written out as text, with tools on offer and none run, never happened. Say so rather
  // than let the reply read as done; the text stays, and the failed reply isn't sent back later.
  if (
    status === "complete" &&
    tools.length > 0 &&
    toolParts().length === 0 &&
    hasTextToolCall(segments.map((p) => (p.type === "text" ? p.text : "")).join("\n"))
  ) {
    status = "error";
    error = TEXT_TOOL_CALL_ERROR;
  }

  // Calls still waiting when the reply ended never ran.
  for (let i = 0; i < segments.length; i++) {
    const p = segments[i]!;
    if (p.type === "tool" && p.meta.status === "pending")
      segments[i] = { ...p, meta: { ...p.meta, status: "cancelled" } };
  }
  apply(open);
  const m = reply(open);
  if (m) m.meta = { ...m.meta, status, ...(error ? { error } : {}) };
  open = await saveChatFile(open);
  apply(open);
  options.onUpdate?.(open);
  return open;
}
