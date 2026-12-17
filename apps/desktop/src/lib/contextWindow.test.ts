import type { ChatMessage } from "@local-chat/providers";
import { describe, expect, it } from "vitest";
import { clearOldToolResults, dropOldestToolRounds, windowConversation } from "./contextWindow";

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

describe("clearing old tool results", () => {
  const call = (id: string): ChatMessage => ({
    role: "assistant",
    content: [{ type: "tool_call", id, name: "read_note", input: {} }],
  });
  const result = (id: string, chars: number): ChatMessage => ({
    role: "user",
    content: [{ type: "tool_result", callId: id, content: "r".repeat(chars) }],
  });
  const text = (m: ChatMessage) => (m.content[0] as { content: string }).content;

  it("changes nothing while the conversation fits", () => {
    const all = [user("a"), call("1"), result("1", 100), bot("b")];
    const out = clearOldToolResults(all, { maxMessages: 60, maxChars: 10_000 });
    expect(out.cleared).toBe(0);
    expect(out.messages).toBe(all);
  });

  it("clears the oldest results first, and only as many as needed", () => {
    const all = [
      user("a"),
      call("1"),
      result("1", 4000),
      call("2"),
      result("2", 4000),
      call("3"),
      result("3", 4000),
      bot("done"),
    ];
    const out = clearOldToolResults(all, { maxMessages: 60, maxChars: 9000 }, 1);
    expect(out.cleared).toBe(1);
    expect(text(out.messages[2]!)).toMatch(/^\[Cleared to save space: this tool result was 4,000/);
    expect(text(out.messages[4]!)).toHaveLength(4000);
    expect(text(out.messages[6]!)).toHaveLength(4000);
  });

  it("always keeps the newest results whole, and leaves the input alone", () => {
    const all = [call("1"), result("1", 5000), call("2"), result("2", 5000)];
    const out = clearOldToolResults(all, { maxMessages: 60, maxChars: 100 }, 2);
    expect(out.cleared).toBe(0);
    const out2 = clearOldToolResults(all, { maxMessages: 60, maxChars: 100 }, 1);
    expect(out2.cleared).toBe(1);
    expect(text(all[1]!)).toHaveLength(5000);
  });

  it("keeps each call paired with its result", () => {
    const all = [call("1"), result("1", 5000), call("2"), result("2", 5000)];
    const out = clearOldToolResults(all, { maxMessages: 60, maxChars: 6000 }, 1);
    const block = out.messages[1]!.content[0] as { type: string; callId: string };
    expect(block).toMatchObject({ type: "tool_result", callId: "1" });
  });
});

describe("leaving out old tool rounds", () => {
  const user = (text: string): ChatMessage => ({ role: "user", content: [{ type: "text", text }] });
  const call = (id: string): ChatMessage => ({
    role: "assistant",
    content: [{ type: "tool_call", id, name: "read_note", input: {} }],
  });
  const result = (id: string, chars: number): ChatMessage => ({
    role: "user",
    content: [{ type: "tool_result", callId: id, content: "r".repeat(chars), isError: false }],
  });

  it("drops the oldest rounds until it fits, keeping the newest and the user's message", () => {
    const all = [
      user("go"),
      call("a"),
      result("a", 500),
      call("b"),
      result("b", 500),
      call("c"),
      result("c", 500),
    ];
    const out = dropOldestToolRounds(all, { maxMessages: Infinity, maxChars: 900 });
    expect(out.dropped).toBe(2);
    expect(out.messages).toHaveLength(3);
    expect(out.messages[0]).toBe(all[0]);
    expect(out.messages[2]).toBe(all[6]);
  });

  it("changes nothing when it fits, when only one round is left, or without a user message", () => {
    const all = [user("go"), call("a"), result("a", 500)];
    expect(dropOldestToolRounds(all, { maxMessages: Infinity, maxChars: 10 }).dropped).toBe(0);
    expect(dropOldestToolRounds(all, { maxMessages: Infinity, maxChars: 10_000 }).dropped).toBe(0);
    expect(
      dropOldestToolRounds(all.slice(1), { maxMessages: Infinity, maxChars: 10 }).dropped,
    ).toBe(0);
  });
});
