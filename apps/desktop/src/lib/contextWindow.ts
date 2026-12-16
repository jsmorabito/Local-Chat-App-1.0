// A long-running conversation keeps every message in its file, but only the most recent ones are
// sent to the model, so it can run for months without hitting the model's limit. Before any
// message is dropped, the oldest tool results are cleared: they are usually most of the size, and
// the reply that followed each one already says what mattered in it.
import type { ChatMessage, ContentBlock } from "@local-chat/providers";

export interface WindowLimits {
  maxMessages: number;
  /** Rough size of the text sent, in characters. */
  maxChars: number;
}

export const QUICK_LIMITS: WindowLimits = { maxMessages: 60, maxChars: 80_000 };

function size(m: ChatMessage): number {
  return m.content.reduce((n, b) => n + JSON.stringify(b).length, 0);
}

/** Rough size of a conversation, in characters. */
export const conversationSize = (messages: ChatMessage[]): number =>
  messages.reduce((n, m) => n + size(m), 0);

const hasToolResult = (blocks: ContentBlock[]) => blocks.some((b) => b.type === "tool_result");

export interface Windowed {
  messages: ChatMessage[];
  /** How many of the oldest messages were left out. */
  dropped: number;
}

/**
 * The newest messages that fit. The window starts at a user message with no tool result, so a
 * tool call is never separated from its result and the conversation still opens with the user.
 */
export function windowConversation(messages: ChatMessage[], limits: WindowLimits): Windowed {
  let start = messages.length;
  let chars = 0;
  while (start > 0) {
    const next = size(messages[start - 1]!);
    if (messages.length - start >= limits.maxMessages || chars + next > limits.maxChars) break;
    chars += next;
    start--;
  }
  // Always keep at least the latest message, even if it alone is over the budget.
  if (start === messages.length && messages.length > 0) start = messages.length - 1;
  while (start < messages.length) {
    const m = messages[start]!;
    if (m.role === "user" && !hasToolResult(m.content)) break;
    start++;
  }
  // Everything left was assistant or tool turns: fall back to the whole conversation.
  if (start >= messages.length) return { messages, dropped: 0 };
  return { messages: messages.slice(start), dropped: start };
}

/**
 * Inside one reply: leaves out the oldest tool rounds (a call and its result) after the latest
 * plain user message until what is left fits, keeping the newest round. The conversation still
 * alternates, so it stays valid; what was dropped is in the chat file.
 */
export function dropOldestToolRounds(
  messages: ChatMessage[],
  limits: WindowLimits,
): { messages: ChatMessage[]; dropped: number } {
  let last = -1;
  messages.forEach((m, i) => {
    if (m.role === "user" && !hasToolResult(m.content)) last = i;
  });
  if (last < 0) return { messages, dropped: 0 };
  let total = conversationSize(messages);
  let rounds = 0;
  let at = last + 1;
  // Rounds come in twos: the assistant's call, then the user turn holding the results.
  while (
    at + 1 < messages.length &&
    messages[at]!.role === "assistant" &&
    hasToolResult(messages[at + 1]!.content)
  ) {
    rounds++;
    at += 2;
  }
  let drop = 0;
  while (total > limits.maxChars && rounds - drop > 1) {
    total -= size(messages[last + 1 + drop * 2]!) + size(messages[last + 2 + drop * 2]!);
    drop++;
  }
  if (drop === 0) return { messages, dropped: 0 };
  const cut = last + 1 + drop * 2;
  return { messages: [...messages.slice(0, last + 1), ...messages.slice(cut)], dropped: drop };
}

/** The newest tool results are always kept whole, so the model can still read what it just did. */
export const KEEP_TOOL_RESULTS = 4;

export interface Cleared {
  messages: ChatMessage[];
  /** How many tool results were replaced by a short note. */
  cleared: number;
}

const placeholder = (chars: number) =>
  `[Cleared to save space: this tool result was ${chars.toLocaleString("en-US")} characters. The chat file still has it.]`;

/**
 * Replaces the oldest tool results with a short note until what is left fits the character budget,
 * keeping the newest `keep` whole. Nothing changes while the conversation already fits. The calls
 * and results stay paired, so the conversation is still valid; the messages are not changed in
 * place.
 */
export function clearOldToolResults(
  messages: ChatMessage[],
  limits: WindowLimits,
  keep: number = KEEP_TOOL_RESULTS,
): Cleared {
  let total = messages.reduce((n, m) => n + size(m), 0);
  if (total <= limits.maxChars) return { messages, cleared: 0 };
  // Every tool result, oldest first, as where it is and how big it is.
  const results: { m: number; b: number; chars: number }[] = [];
  messages.forEach((msg, m) =>
    msg.content.forEach((block, b) => {
      if (block.type === "tool_result") results.push({ m, b, chars: block.content.length });
    }),
  );
  const candidates = results.slice(0, Math.max(0, results.length - keep));
  const clear = new Set<string>();
  for (const r of candidates) {
    if (total <= limits.maxChars) break;
    const note = placeholder(r.chars);
    // Not worth it when the note is no smaller than what it replaces.
    if (r.chars <= note.length) continue;
    clear.add(`${r.m}:${r.b}`);
    total -= r.chars - note.length;
  }
  if (clear.size === 0) return { messages, cleared: 0 };
  const out = messages.map((msg, m) =>
    msg.content.some((_, b) => clear.has(`${m}:${b}`))
      ? {
          ...msg,
          content: msg.content.map((block, b) =>
            clear.has(`${m}:${b}`) && block.type === "tool_result"
              ? { ...block, content: placeholder(block.content.length) }
              : block,
          ),
        }
      : msg,
  );
  return { messages: out, cleared: clear.size };
}
