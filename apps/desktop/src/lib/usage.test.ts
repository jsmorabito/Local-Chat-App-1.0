// @vitest-environment jsdom
// Counting model calls: one line per call, under the right purpose, with tokens only.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { MockProvider, textReply } from "@local-chat/providers";
import { afterEach, describe, expect, it } from "vitest";
import { forPurpose, withUsage } from "./usage";

afterEach(() => clearMocks());

function logged() {
  const calls: Record<string, unknown>[] = [];
  mockIPC((cmd, args) => {
    if (cmd === "record_usage") calls.push(args as Record<string, unknown>);
    return null;
  });
  return calls;
}

async function run(p: ReturnType<typeof withUsage>) {
  for await (const _ of p.stream({
    model: "m1",
    messages: [{ role: "user", content: [{ type: "text", text: "secret words" }] }],
  }))
    void _;
}

describe("withUsage", () => {
  it("counts a call with the tokens the provider reported, and no text", async () => {
    const calls = logged();
    await run(
      withUsage(
        new MockProvider({
          scripts: [textReply("hi", { usage: { inputTokens: 12, outputTokens: 3 } })],
        }),
      ),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ model: "m1", input: 12, output: 3, purpose: "chat" });
    expect(JSON.stringify(calls[0])).not.toContain("secret");
  });

  it("counts a call with no usage once, with unknown tokens", async () => {
    const calls = logged();
    await run(withUsage(new MockProvider({ scripts: [textReply("hi")] })));
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.input).toBeUndefined();
  });

  it("counts under another purpose without counting twice", async () => {
    const calls = logged();
    const chat = withUsage(
      new MockProvider({
        scripts: [textReply("x", { usage: { inputTokens: 1, outputTokens: 1 } })],
      }),
    );
    await run(forPurpose(chat, "compaction"));
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.purpose).toBe("compaction");
  });

  it("never fails the call when logging fails", async () => {
    mockIPC(() => {
      throw new Error("disk full");
    });
    await expect(
      run(withUsage(new MockProvider({ scripts: [textReply("hi")] }))),
    ).resolves.toBeUndefined();
  });
});
