// Which purpose the background model calls are counted under in the usage log: a summary for
// compaction is "compaction", and the injection check is "helper", never plain chat.
import { MockProvider, textReply } from "@local-chat/providers";
import { beforeEach, describe, expect, it, vi } from "vitest";

const recorded: unknown[][] = [];
vi.mock("./backend", async (original) => ({
  ...(await original<typeof import("./backend")>()),
  recordUsage: vi.fn(async (...args: unknown[]) => void recorded.push(args)),
}));

import { screenResult } from "./injection";
import { foldSummary } from "./rollingSummary";
import { withUsage } from "./usage";

beforeEach(() => {
  recorded.length = 0;
});

const user = (text: string) => ({
  role: "user" as const,
  content: [{ type: "text" as const, text }],
});
const usage = { inputTokens: 4, outputTokens: 2 };

describe("usage purposes", () => {
  it("counts a compaction summary as compaction, once", async () => {
    const chat = withUsage(new MockProvider({ scripts: [textReply("Summary.", { usage })] }));
    expect(await foldSummary(chat, "m1", "", [user("a")])).toBe("Summary.");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]![4]).toBe("compaction");
  });

  it("counts the injection check as a helper call", async () => {
    const chat = withUsage(
      new MockProvider({
        scripts: [textReply('{"injection":false,"reason":"Fine"}', { usage })],
      }),
    );
    await screenResult("read_note", "A calm note.", { provider: chat, model: "rev-1" });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]![4]).toBe("helper");
  });
});
