// Reply buttons (`suggest_replies`): a few short answers under the assistant's latest reply that
// the user can send with one click. Rust checks the call; this reads it back from the chat.
import type { Message } from "@local-chat/chat-format";

export const SUGGEST_TOOL = "suggest_replies";
const MAX_REPLIES = 4;
const MAX_LEN = 60;

/** The buttons a reply offers: from its last accepted `suggest_replies` call, cleaned up. */
export function suggestedReplies(message: Pick<Message, "role" | "parts">): string[] {
  if (message.role !== "assistant") return [];
  const call = (message.parts ?? [])
    .filter((p) => p.type === "tool" && p.name === SUGGEST_TOOL && p.meta.status === "ok")
    .at(-1);
  if (!call || call.type !== "tool") return [];
  const raw = (call.input as { replies?: unknown } | null)?.replies;
  const out: string[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    if (typeof r !== "string") continue;
    const text = r.split(/\s+/).filter(Boolean).join(" ");
    // Counted in characters, as Rust counts them (an emoji is one, not two).
    if (!text || [...text].length > MAX_LEN) continue;
    if (out.some((o) => o.toLowerCase() === text.toLowerCase())) continue;
    out.push(text);
  }
  return out.slice(0, MAX_REPLIES);
}
