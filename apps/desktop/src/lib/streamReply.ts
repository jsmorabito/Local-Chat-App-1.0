// Streams an assistant reply into a chat file (build plan task 3.4). The reply is saved while
// it arrives (merge-safe saves, so outside edits survive), marked `status: streaming` until it
// ends; if the app crashes mid-reply, the file keeps the partial text with that status and the
// chat shows it as interrupted (chat-format.md §3.2).
import { capToolResult, type Chat, type Part, type ToolPart } from "@local-chat/chat-format";
import {
  ProviderError,
  redactRequest,
  redactText,
  type ThinkingBlock,
  type ToolCallBlock,
  type ToolResultBlock,
  type ChatMessage,
  type Provider,
  type RedactionOptions,
  type SecretCategory,
  type StreamEvent,
} from "@local-chat/providers";
import { buildProviderMessages, type AttachmentLoader } from "./attachmentContent";
import { readAttachment } from "./backend";
import { newMessageId, saveChatFile, type OpenChat } from "./chats";
import { messageText } from "./messageParts";
import { hasTextToolCall, TEXT_TOOL_CALL_ERROR } from "./textToolCall";
import { combineSystem } from "./projectContext";
import {
  QUICK_LIMITS,
  clearOldToolResults,
  conversationSize,
  dropOldestToolRounds,
  windowConversation,
  type WindowLimits,
} from "./contextWindow";
import { MIN_MESSAGE_CHARS, budgetFor, contextWindowOf } from "./modelLimits";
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

/** Most times a reply cut off by the length limit is asked to carry on, and empty ones retried. */
const MAX_CONTINUES = 3;
// How often a silent reply checks for a new message, in milliseconds.
export const REDIRECT_CHECK_MS = 150;
const MAX_EMPTY_RETRIES = 2;
const CONTINUE_NOTE =
  "Your last message was cut off by the length limit. Continue exactly where you stopped, without repeating anything.";
export const CUT_OFF_ERROR =
  "The reply kept hitting the model's length limit and was cut off. Send a message to let it continue.";
export const EMPTY_REPLY_ERROR = "The model returned an empty reply. Try sending it again.";

const STEP_LIMIT_NOTE =
  "You have used all the tool steps you are allowed in this reply. Don't call any more tools. Tell the user what you did, what you found, and what is still left to do.";
/** An exact call that has already given the same result this many times in a row isn't run again. */
const MAX_SAME_RESULTS = 2;
export const REPEATED_CALL_NOTE =
  "This exact call has already given the same result twice, so it was not run again. Try something different, or answer with what you have.";
/** Tools a model calls again on purpose to see something change; never counted as repeats. */
const POLLING_TOOLS = new Set([
  "process_list",
  "process_read",
  "browser_read",
  "screenshot",
  "clipboard_read",
]);
/**
 * Said once when a reply ends while its to-do list still has open items. A small model often
 * writes the list and then stops after the first step.
 */
export const OPEN_TODO_NOTE =
  "Your to-do list still has open items. Carry on with the next one now. If the rest is done or no longer needed, update the list first, then give the user the result.";
/** How many items of a `todo` call's list are not completed. */
export function openTodoItems(input: unknown): number {
  const items = (input as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return 0;
  return items.filter((i) => (i as { status?: unknown } | null)?.status !== "completed").length;
}
/** Longest reasoning kept from one step (only for servers that echo it back unsigned). */
const MAX_REASONING_CHARS = 8000;
const callKey = (call: { name: string; input: unknown }) =>
  `${call.name}\n${JSON.stringify(call.input ?? {})}`;

/** What to tell the user while a request waits to be tried again. */
export function retryNote(e: { kind: string; delayMs: number; attempt: number; max: number }) {
  const why =
    e.kind === "rate_limit"
      ? "Rate limited"
      : e.kind === "network"
        ? "Can't reach the provider"
        : e.kind === "timeout"
          ? "The provider timed out"
          : "The provider is busy";
  const secs = Math.max(1, Math.round(e.delayMs / 1000));
  return `${why}, trying again in ${secs}s (${e.attempt} of ${e.max})`;
}

export interface StreamOptions {
  signal?: AbortSignal;
  /** Used when the chat has no system prompt of its own. */
  defaultSystemPrompt?: string | null;
  redaction?: RedactionOptions;
  /** Called after every change (text arriving, saves). */
  onUpdate?: (open: OpenChat) => void;
  /** The provider is busy or unreachable and the request will be tried again; null once it ends. */
  onWaiting?: (note: string | null) => void;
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
  /** The model that writes the rolling summary; without one, the chat's own model does. */
  helper?: { provider: Provider; model: string } | null;
  /**
   * Fold the old part of a long chat into a summary before the model's window fills (Settings ›
   * General › Experimental). Without it only the long-running threads (the quick chat's and the
   * sidebar channels), which always have a message limit, are cut down.
   */
  compaction?: boolean;
  /**
   * Asked while text arrives and between tool calls. True means you sent a new message and the
   * reply should wrap up at the next safe point: a tool already running finishes, the calls
   * after it are skipped, and the reply is kept as complete so the model sees what it did.
   */
  shouldYield?: () => boolean;
}

/** Why a call was left unrun when the user sent a new message first. */
export const SKIPPED_FOR_NEW_MESSAGE = "You sent a new message, so this call was skipped.";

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
  // The tools are part of every request, so what they take is left out of the room for messages.
  const host = options.tools;
  let tools = host ? await host.definitions() : [];
  const built = await buildProviderMessages(open.chat, {
    images: target.provider.capabilities(target.model).images,
    model: target.model,
    load:
      options.loadAttachment ??
      ((link, folderId) => readAttachment(ref.libraryId, ref.path, folderId, link)),
  });
  // A chat that would fill the model's context keeps every message in the file but sends only the
  // newest ones, with a summary of the rest; the model is told, and where the rest is, so it can
  // look things up. Long-running threads (the quick chat's and sidebar channels) always have a
  // message limit; any chat is compacted when the model's window is known and would be filled.
  const long = isLongRunning(fields.tags);
  const fixedChars = (system?.length ?? 0) + JSON.stringify(tools).length;
  // A short conversation can't reach the floor, so the provider isn't asked about it yet; a tool
  // loop asks later, once the reply has grown past it.
  const compacting = long || options.compaction === true;
  let looked =
    compacting && (long || conversationSize(built.messages) + fixedChars > MIN_MESSAGE_CHARS);
  const window = looked
    ? await contextWindowOf(target.provider, target.providerId, target.model)
    : undefined;
  const budget = budgetFor(window, fixedChars);
  const limits: WindowLimits | null = long
    ? { ...QUICK_LIMITS, maxChars: Math.min(QUICK_LIMITS.maxChars, budget ?? Infinity) }
    : budget === null
      ? null
      : { maxMessages: Infinity, maxChars: budget };
  let compactNotice: string | null = null;
  // A summary whose last message is no longer in the chat (deleted, or the chat was branched
  // before it) covers nothing (chat-format.md §2.7), so it isn't sent and is written again.
  if (
    fields.summaryThrough &&
    !open.chat.body.messages.some((m) => m.meta?.id === fields.summaryThrough)
  ) {
    delete fields.summary;
    delete fields.summaryThrough;
  }
  if (limits) {
    // Old tool results go first, so fewer messages have to be dropped.
    const trimmed = clearOldToolResults(built.messages, limits);
    const windowed = windowConversation(trimmed.messages, limits);
    const notes: string[] = [];
    if (trimmed.cleared > 0) {
      notes.push(
        `${trimmed.cleared} older tool results were cleared to save space and show a short note instead. If you need one again, run the tool again or look in the chat file.`,
      );
    }
    if (windowed.dropped > 0) {
      if (!long)
        compactNotice =
          "Earlier messages in this chat are summarized for the model. They are all still in the file.";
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
        let next = await foldSummary(
          options.helper?.provider ?? target.provider,
          options.helper?.model ?? target.model,
          fields.summary ?? "",
          folded.messages,
          options.signal,
        );
        // A small helper model sometimes answers with nothing; the chat's own model then tries.
        if (!next && options.helper)
          next = await foldSummary(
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
        `This is a long conversation: the ${windowed.dropped} oldest messages are not shown here. They are saved in the chat file "${ref.path}" in the user's library, which you can search with search_chats or open with read_note.`,
      );
    }
    if (trimmed.cleared > 0 || windowed.dropped > 0) {
      built.messages = windowed.messages;
      const note = notes.join("\n\n");
      system = system ? `${system}\n\n${note}` : note;
    }
  }
  const notices = [
    ...(project?.notices ?? []),
    ...built.notices,
    ...(compactNotice ? [compactNotice] : []),
  ];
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
  const maxSteps = options.maxToolSteps ?? DEFAULT_MAX_TOOL_STEPS;
  let conversation = [...request.messages];
  const aborted = () => options.signal?.aborted === true;
  // The model's stream is ended through its own controller, so a new message can end it without
  // counting as Stop (which keeps nothing of the reply for the model).
  const wrap = new AbortController();
  if (aborted()) wrap.abort();
  else options.signal?.addEventListener("abort", () => wrap.abort(), { once: true });
  let yielded = false;
  const wantsYield = () => {
    if (!yielded && options.shouldYield?.() === true) yielded = true;
    return yielded;
  };
  // The model can be silent for a while, so a new message is also looked for on a timer.
  const poll = options.shouldYield
    ? setInterval(() => {
        if (wantsYield()) wrap.abort();
      }, REDIRECT_CHECK_MS)
    : undefined;
  // Room for messages inside one reply: the same budget, less what tools loaded since the start
  // add to every request.
  const toolCharsAtStart = JSON.stringify(tools).length;
  let loopBase = limits;
  let loopBudget = budget;
  const loopLimitsFor = (): WindowLimits | null =>
    loopBase && loopBudget !== null
      ? {
          ...loopBase,
          maxChars: Math.max(
            MIN_MESSAGE_CHARS,
            loopBase.maxChars - (JSON.stringify(tools).length - toolCharsAtStart),
          ),
        }
      : loopBase;
  /**
   * The model events for one step. When the server says the request is too long before anything
   * has come back, the conversation is shrunk once (old tool results cleared harder, then the
   * oldest messages left out) and the step is tried again.
   */
  async function* modelEvents(): AsyncGenerator<StreamEvent> {
    let retried = false;
    for (;;) {
      let emitted = false;
      try {
        for await (const event of target.provider.stream({
          ...request,
          messages: conversation,
          ...(tools.length > 0
            ? { tools, system: withToolNote(request.system, target.model) }
            : {}),
          signal: wrap.signal,
        })) {
          if (event.type !== "retry") emitted = true;
          yield event;
        }
        return;
      } catch (e) {
        if (retried || emitted || aborted()) throw e;
        if (!(e instanceof ProviderError) || e.kind !== "context_length") throw e;
        // Trimming a chat to fit is compaction, so with it off the server's refusal stands.
        if (!compacting) throw e;
        retried = true;
        const half: WindowLimits = {
          maxMessages: Infinity,
          maxChars: Math.max(MIN_MESSAGE_CHARS, Math.floor(conversationSize(conversation) / 2)),
        };
        const cleared = clearOldToolResults(conversation, half, 1);
        const windowed = windowConversation(cleared.messages, half);
        // A reply that is mostly tool calls has no earlier user message to start a window at, so
        // its oldest tool rounds are left out instead.
        const rounds =
          windowed.dropped === 0
            ? dropOldestToolRounds(windowed.messages, half)
            : { messages: windowed.messages, dropped: 0 };
        if (cleared.cleared === 0 && windowed.dropped === 0 && rounds.dropped === 0) throw e;
        conversation = rounds.messages;
        options.onNotice?.([
          "The conversation was too long for the model, so older messages were left out of this reply.",
        ]);
      }
    }
  }

  let cutOffs = 0;
  let emptyReplies = 0;
  // The last request of a reply that ran out of tool steps: no tools, so the model has to say
  // where things stand instead of the reply just ending mid-task.
  let grace = false;
  // Open items on the model's latest to-do list, and whether it was reminded about them yet.
  let openTodos = 0;
  let todoNudged = false;
  // How often each exact call has given the same result in a row, to stop a model that keeps
  // repeating one.
  const repeats = new Map<string, { same: number; result: string | undefined }>();
  try {
    for (let step = 0; ; step++) {
      if (step > 0 && host?.dynamic && !grace) tools = await host.definitions();
      // The results of the earlier steps can fill the context, so the oldest are cleared again.
      if (
        compacting &&
        step > 0 &&
        !looked &&
        conversationSize(conversation) + fixedChars > MIN_MESSAGE_CHARS
      ) {
        looked = true;
        loopBudget = budgetFor(
          await contextWindowOf(target.provider, target.providerId, target.model),
          fixedChars,
        );
        if (loopBudget !== null) loopBase = { maxMessages: Infinity, maxChars: loopBudget };
      }
      const loopLimits = step > 0 ? loopLimitsFor() : null;
      if (loopLimits) conversation = clearOldToolResults(conversation, loopLimits).messages;
      let stepText = "";
      const calls: ToolCallBlock[] = [];
      let stopReason: string | undefined;
      // The model's own reasoning this step: sent back with its tool calls, since some providers
      // (DeepSeek, Anthropic with extended thinking) refuse the next request without it. It is
      // not shown or saved in the chat file.
      const thinking: ThinkingBlock[] = [];
      // The provider ran tools itself in this step (Claude Code): repeating the request would
      // run them again, so an empty or cut-off step is never retried.
      let providerRanTools = false;
      for await (const event of modelEvents()) {
        // A new message came in: what the model writes from here on is dropped.
        if ((event.type === "text" || event.type === "tool_call") && wantsYield()) {
          wrap.abort();
          continue;
        }
        if (event.type === "retry") {
          options.onWaiting?.(retryNote(event));
          continue;
        }
        options.onWaiting?.(null);
        if (event.type === "text") {
          stepText += event.text;
          appendText(event.text);
          apply(open);
          options.onUpdate?.(open);
          if (Date.now() - lastSave >= every) await save();
        } else if (event.type === "thinking") {
          // Signed blocks (Anthropic) must go back whole; unsigned ones are trimmed.
          thinking.push(
            event.block.signature || event.block.redactedData
              ? event.block
              : { ...event.block, text: event.block.text.slice(0, MAX_REASONING_CHARS) },
          );
        } else if (event.type === "tool_call") {
          calls.push({ ...event, type: "tool_call" });
        } else if (event.type === "tool_started") {
          providerRanTools = true;
          // A tool the provider runs itself (Claude Code, through the permission gate): shown
          // as it starts and as it finishes, never run here. Told twice, it is still one call.
          const known = segments.findIndex((p) => p.type === "tool" && p.meta.id === event.id);
          if (known >= 0) {
            // The call was shown when it began, with no input yet; now it has its input.
            const earlier = segments[known];
            if (earlier?.type === "tool" && earlier.meta.status === "pending") {
              segments[known] = { ...earlier, input: event.input };
              options.onUpdate?.(open);
              await save();
            }
            continue;
          }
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
        // A new message ended it, not Stop: what it wrote stays, as a complete reply.
        if (yielded && !aborted()) break;
        status = "cancelled";
        break;
      }
      if (stopReason === "refusal") {
        status = "error";
        error = "The model declined to answer.";
        break;
      }
      if (grace) break;
      if (calls.length === 0 && !providerRanTools && !wantsYield()) {
        // The model ran into its length limit mid-answer: ask it to carry on instead of saving a
        // half-finished reply as complete.
        if (stopReason === "max_tokens" && stepText.trim() !== "") {
          if (cutOffs++ >= MAX_CONTINUES) {
            status = "error";
            error = CUT_OFF_ERROR;
            break;
          }
          conversation.push(
            { role: "assistant", content: [{ type: "text", text: stepText }] },
            { role: "user", content: [{ type: "text", text: CONTINUE_NOTE }] },
          );
          continue;
        }
        // Nothing came back at all: often a one-off, so the same request is tried again.
        if ((stopReason === "end" || stopReason === "max_tokens") && stepText.trim() === "") {
          if (emptyReplies++ < MAX_EMPTY_RETRIES) continue;
          // After tool work the reply stands as it is; with nothing done it is a failure.
          if (toolParts().length === 0 && replyText().trim() === "") {
            status = "error";
            error = EMPTY_REPLY_ERROR;
          }
          break;
        }
        // The reply is about to end with the to-do list unfinished: remind the model once.
        if (
          stopReason === "end" &&
          openTodos > 0 &&
          !todoNudged &&
          host &&
          stepText.trim() !== "" &&
          // A model that stopped to ask you something shouldn't be told to carry on.
          !/[?？]\s*$/.test(stepText.trim())
        ) {
          todoNudged = true;
          conversation.push(
            { role: "assistant", content: [{ type: "text", text: stepText }] },
            { role: "user", content: [{ type: "text", text: OPEN_TODO_NOTE }] },
          );
          continue;
        }
      }
      if (stopReason !== "tool_calls" || calls.length === 0 || !host) break;

      conversation.push({
        role: "assistant",
        content: [
          ...thinking,
          ...(stepText ? [{ type: "text" as const, text: stepText }] : []),
          ...calls,
        ],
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
        else if (wantsYield()) outcome = { status: "cancelled", reason: SKIPPED_FOR_NEW_MESSAGE };
        else if (call.invalidInput !== undefined)
          outcome = {
            status: "error",
            result: `The tool input wasn't valid JSON, so the tool wasn't run: ${call.invalidInput}`,
          };
        else if (
          !POLLING_TOOLS.has(call.name) &&
          (repeats.get(callKey(call))?.same ?? 0) >= MAX_SAME_RESULTS
        )
          outcome = { status: "error", result: REPEATED_CALL_NOTE };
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
          if (call.name === "todo" && outcome.status === "ok")
            openTodos = openTodoItems(call.input);
          if (outcome.status === "ok" || outcome.status === "error") {
            const key = callKey(call);
            const before = repeats.get(key);
            repeats.set(key, {
              same: before && before.result === outcome.result ? before.same + 1 : 1,
              result: outcome.result,
            });
          }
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
        // The app's own answer to a made-up tool name is fixed text, not outside content.
        // Only for an error on a name that wasn't offered: a real tool's result that merely starts
        // with the same words is still screened.
        const unknownTool =
          outcome.status === "error" &&
          !tools.some((t) => t.name === call.name) &&
          done.result?.startsWith(`There is no tool named "${call.name}"`) === true;
        if (options.screen && done.result !== undefined && !unknownTool && !aborted()) {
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
            // A reviewer that only failed to answer found nothing: the chat stays in Auto.
            if (!verdict.unchecked) host.restrict?.();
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
      if (wantsYield()) break;
      if (step + 1 >= maxSteps) {
        options.onNotice?.([
          `The reply stopped after ${maxSteps} tool steps. Send a message to let it continue.`,
        ]);
        // One more request, without tools, so the reply ends with where things stand.
        // The tools stay in the request (some providers refuse a conversation full of tool calls
        // without them); anything the model calls in this last step is ignored.
        grace = true;
        const last = conversation[conversation.length - 1]!;
        conversation[conversation.length - 1] = {
          ...last,
          content: [...last.content, { type: "text", text: STEP_LIMIT_NOTE }],
        };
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

  clearInterval(poll);
  // A new message that came before the model wrote anything leaves nothing to keep.
  if (yielded && status === "complete" && replyText().trim() === "" && toolParts().length === 0)
    status = "cancelled";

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
