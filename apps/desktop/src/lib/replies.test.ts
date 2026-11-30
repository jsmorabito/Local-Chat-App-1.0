import type { ToolPart } from "@local-chat/chat-format";
import { describe, expect, it } from "vitest";
import { suggestedReplies } from "./replies";
import { describeCall } from "./toolSummary";

const call = (replies: unknown, status = "ok"): ToolPart => ({
  type: "tool",
  name: "suggest_replies",
  meta: { status: status as "ok" },
  input: { replies },
});

describe("suggested replies", () => {
  it("come from the reply's last accepted call, cleaned up", () => {
    const parts = [
      call(["Old"]),
      call([" Connect  GitHub ", "connect github", "", 3, "x".repeat(61), "A", "B", "C", "D"]),
    ];
    expect(suggestedReplies({ role: "assistant", parts })).toEqual([
      "Connect GitHub",
      "A",
      "B",
      "C",
    ]);
  });

  it("count an emoji as one character, as Rust does", () => {
    const sixty = "🙂".repeat(60);
    expect(suggestedReplies({ role: "assistant", parts: [call([sixty])] })).toEqual([sixty]);
  });

  it("aren't shown for a refused call or a user message", () => {
    expect(suggestedReplies({ role: "assistant", parts: [call(["Yes"], "error")] })).toEqual([]);
    expect(suggestedReplies({ role: "user", parts: [call(["Yes"])] })).toEqual([]);
    expect(suggestedReplies({ role: "assistant", parts: [] })).toEqual([]);
  });

  it("read in plain words in the tool line", () => {
    expect(describeCall(call(["Yes"]), false)).toBe("Suggested replies");
  });
});
