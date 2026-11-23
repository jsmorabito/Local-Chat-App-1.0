import type { ChatMessage } from "@local-chat/providers";
import { describe, expect, it } from "vitest";
import { windowConversation } from "./contextWindow";

const user = (text: string): ChatMessage => ({ role: "user", content: [{ type: "text", text }] });
const bot = (text: string): ChatMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
});
const LIMITS = { maxMessages: 4, maxChars: 10_000 };

describe("context window", () => {
  it("sends everything when it fits", () => {
    const all = [user("a"), bot("b"), user("c")];
    expect(windowConversation(all, LIMITS)).toEqual({ messages: all, dropped: 0 });
  });

  it("keeps the newest messages and starts at a user message", () => {
    const all = [user("1"), bot("2"), user("3"), bot("4"), user("5"), bot("6")];
    const out = windowConversation(all, LIMITS);
    // The newest 4 are 3,4,5,6 and that already starts with a user message.
    expect(out.messages.map((m) => (m.content[0] as { text: string }).text)).toEqual([
      "3",
      "4",
      "5",
      "6",
    ]);
    expect(out.dropped).toBe(2);
  });

  it("moves forward to a user message when the cut lands on an assistant turn", () => {
    const all = [user("1"), bot("2"), user("3"), bot("4"), bot("5"), user("6")];
    // The newest 3 start on an assistant message, so the window moves on to the user's.
    const out = windowConversation(all, { maxMessages: 3, maxChars: 10_000 });
    expect(out.messages[0]!.role).toBe("user");
    expect(out.messages.map((m) => (m.content[0] as { text: string }).text)).toEqual(["6"]);
  });

  it("never starts on a tool result, which would be cut off from its call", () => {
    const result: ChatMessage = {
      role: "user",
      content: [{ type: "tool_result", callId: "c1", content: "ok" }],
    };
    const all = [user("1"), bot("2"), result, bot("3"), user("4"), bot("5")];
    const out = windowConversation(all, { maxMessages: 4, maxChars: 10_000 });
    expect(out.messages[0]).toEqual(user("4"));
  });

  it("respects the character budget but always keeps the latest message", () => {
    const big = "x".repeat(500);
    const all = [user(big), bot(big), user(big)];
    const out = windowConversation(all, { maxMessages: 10, maxChars: 100 });
    expect(out.messages).toEqual([user(big)]);
    expect(out.dropped).toBe(2);
  });
});
