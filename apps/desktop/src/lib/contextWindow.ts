// A long-running conversation keeps every message in its file, but only the most recent ones are
// sent to the model, so it can run for months without hitting the model's limit.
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
