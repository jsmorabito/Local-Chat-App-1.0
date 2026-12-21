// @vitest-environment jsdom
// Any chat is compacted before it fills the model's context, a long tool loop clears old results
// as it goes, and a "too long" answer from the server is tried once more with less.
import { newChat, parseChat, serializeChat } from "@local-chat/chat-format";
import { MockProvider, ProviderError, textReply, toolCallReply } from "@local-chat/providers";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { openChatFile, refFromKey } from "./chats";
import { forgetContextWindows } from "./modelLimits";
import { streamReply, type ReplyTarget } from "./streamReply";
import type { ToolHost } from "./tools";

const KEY = "lib-1/ordinary.md";

/** An ordinary chat of `count` messages of `size` characters each, ending with the user's. */
function ordinary(count: number, size = 600) {
  const chat = newChat({
    title: "ordinary",
    created: "2026-10-16T09:00:00.000Z",
    updated: "2026-10-16T09:00:00.000Z",
    model: "mock-model",
    provider: "p1",
    tags: ["llm-chats"],
    id: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07",
  });
  for (let i = 0; i < count; i++) {
    const id = `m_${String(i).padStart(8, "0")}`;
    const text = `${i % 2 === 0 ? "question" : "answer"} ${i} ${"x".repeat(size)}`;
    chat.body.messages.push(
      i % 2 === 0
        ? { role: "user", meta: { id }, text }
        : { role: "assistant", meta: { id, status: "complete" }, text },
    );
  }
  return serializeChat(chat);
}

describe("compacting a chat that isn't long-running", () => {
  let fs: FakeFs;
  beforeEach(() => {
    fs = fakeFs();
    forgetContextWindows();
  });
  afterEach(() => clearMocks());

  /** A provider that reports this context window for the model (none when left out). */
  const target = (provider: MockProvider, contextWindow?: number): ReplyTarget => {
    if (contextWindow) provider.listModels = async () => [{ id: "mock-model", contextWindow }];
    return { provider, providerId: "p1", model: "mock-model" };
  };
  const open = () => openChatFile(refFromKey(KEY)!);

  it("summarizes the oldest messages when the model's window would be filled", async () => {
    // 21 messages of about 600 characters is far over what a 3,000 token window allows.
    fs.files.set(KEY, ordinary(21));
    const provider = new MockProvider({
      scripts: [textReply("Questions 0 to 12 were about stages."), textReply("Sure.")],
    });
    const notices: string[][] = [];
    const done = await streamReply(await open(), target(provider, 3000), {
      compaction: true,
      onNotice: (n) => notices.push(n),
    });
    // The first call writes the summary; the reply carries it and fewer messages.
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[0]!.system).toContain("running summary");
    const sent = provider.requests[1]!;
    expect(sent.system).toContain("Questions 0 to 12 were about stages.");
    expect(sent.messages.length).toBeLessThan(21);
    expect(sent.messages.at(-1)!.role).toBe("user");
    // The file keeps every message, and the summary.
    const saved = parseChat(fs.files.get(KEY)!).chat;
    expect(saved.body.messages).toHaveLength(22);
    expect(saved.frontmatter.fields.summary).toBe("Questions 0 to 12 were about stages.");
    expect(done.chat.body.messages.at(-1)!.text).toBe("Sure.");
    expect(notices.flat().join(" ")).toContain("summarized for the model");
  });

  it("sends a long chat whole, and never asks the window, until compaction is turned on", async () => {
    fs.files.set(KEY, ordinary(21));
    const provider = new MockProvider({ scripts: [textReply("Sure.")] });
    let asked = 0;
    provider.listModels = async () => {
      asked++;
      return [{ id: "mock-model", contextWindow: 3000 }];
    };
    const done = await streamReply(await open(), target(provider, 3000), {});
    expect(asked).toBe(0);
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]!.messages).toHaveLength(21);
    expect(parseChat(fs.files.get(KEY)!).chat.frontmatter.fields.summary).toBeUndefined();
    expect(done.chat.body.messages.at(-1)!.meta?.status).toBe("complete");
  });

  it("leaves a chat alone when it fits, or when the window isn't known", async () => {
    fs.files.set(KEY, ordinary(21));
    const fits = new MockProvider({ scripts: [textReply("Sure.")] });
    await streamReply(await open(), target(fits, 200_000), { compaction: true });
    expect(fits.requests).toHaveLength(1);
    expect(fits.requests[0]!.messages).toHaveLength(21);

    fs.files.set(KEY, ordinary(21));
    const unknown = new MockProvider({ scripts: [textReply("Sure.")] });
    await streamReply(await open(), target(unknown), { compaction: true });
    expect(unknown.requests).toHaveLength(1);
    expect(unknown.requests[0]!.messages).toHaveLength(21);
  });

  it("doesn't ask the provider about a chat too short to matter", async () => {
    fs.files.set(KEY, ordinary(3, 20));
    const provider = new MockProvider({ scripts: [textReply("Sure.")] });
    let asked = 0;
    provider.listModels = async () => {
      asked++;
      return [];
    };
    await streamReply(await open(), target(provider), { compaction: true });
    expect(asked).toBe(0);
  });

  it("sends no summary whose last message is gone, and writes a new one", async () => {
    const stale = 'summary: "Old facts about a deleted message."\nsummary-through: "m_99999999"\n';
    fs.files.set(KEY, ordinary(21).replace("---\n", `---\n${stale}`));
    const provider = new MockProvider({
      scripts: [textReply("Fresh notes."), textReply("Sure.")],
    });
    await streamReply(await open(), target(provider, 3000), { compaction: true });
    expect(provider.requests[1]!.system).not.toContain("Old facts");
    expect(provider.requests[1]!.system).toContain("Fresh notes.");
    const saved = parseChat(fs.files.get(KEY)!).chat.frontmatter.fields;
    expect(saved.summary).toBe("Fresh notes.");
    expect(saved.summaryThrough).not.toBe("m_99999999");
  });

  it("drops the stale summary even when the chat fits and nothing new is summarized", async () => {
    const stale = 'summary: "Old facts."\nsummary-through: "m_99999999"\n';
    fs.files.set(KEY, ordinary(3, 20).replace("---\n", `---\n${stale}`));
    const provider = new MockProvider({ scripts: [textReply("Sure.")] });
    await streamReply(await open(), target(provider), { compaction: true });
    expect(parseChat(fs.files.get(KEY)!).chat.frontmatter.fields.summary).toBeUndefined();
  });

  it("gives a channel the smaller of its own limit and the model's room", async () => {
    // Twelve messages are under the channel's 60, but over what a 3,000 token window allows.
    const chat = ordinary(13).replace("tags:\n  - llm-chats", "tags:\n  - llm-chats\n  - channel");
    fs.files.set(KEY, chat);
    const provider = new MockProvider({ scripts: [textReply("Notes."), textReply("Sure.")] });
    await streamReply(await open(), target(provider, 3000), { compaction: true });
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[1]!.messages.length).toBeLessThan(13);
  });

  it("tries once more with less when the server says the request is too long", async () => {
    fs.files.set(KEY, ordinary(21));
    const tooLong = new ProviderError("context_length", "p1 returned 400: too long", {
      provider: "p1",
    });
    const provider = new MockProvider({
      scripts: [[{ type: "error", error: tooLong }], textReply("Sure.")],
    });
    const notices: string[][] = [];
    const done = await streamReply(await open(), target(provider), {
      compaction: true,
      onNotice: (n) => notices.push(n),
    });
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[1]!.messages.length).toBeLessThan(
      provider.requests[0]!.messages.length,
    );
    expect(provider.requests[1]!.messages.at(-1)!.role).toBe("user");
    expect(done.chat.body.messages.at(-1)).toMatchObject({
      text: "Sure.",
      meta: { status: "complete" },
    });
    expect(notices.flat().join(" ")).toContain("too long for the model");
    // The file still has everything.
    expect(parseChat(fs.files.get(KEY)!).chat.body.messages).toHaveLength(22);
  });

  it("doesn't trim and retry a too-long request while compaction is off", async () => {
    fs.files.set(KEY, ordinary(21));
    const tooLong = new ProviderError("context_length", "p1 returned 400: too long", {
      provider: "p1",
    });
    const provider = new MockProvider({
      scripts: [[{ type: "error", error: tooLong }], textReply("Sure.")],
    });
    const done = await streamReply(await open(), target(provider), {});
    expect(provider.requests).toHaveLength(1);
    expect(done.chat.body.messages.at(-1)!.meta?.status).toBe("error");
  });

  it("gives up after one more try, and when there is nothing to shrink", async () => {
    const tooLong = () => [
      {
        type: "error" as const,
        error: new ProviderError("context_length", "too long", { provider: "p1" }),
      },
    ];
    fs.files.set(KEY, ordinary(21));
    const twice = new MockProvider({ scripts: [tooLong(), tooLong()] });
    const failed = await streamReply(await open(), target(twice), { compaction: true });
    expect(twice.requests).toHaveLength(2);
    expect(failed.chat.body.messages.at(-1)!.meta?.status).toBe("error");

    fs.files.set(KEY, ordinary(1, 10));
    const tiny = new MockProvider({ scripts: [tooLong()] });
    const stuck = await streamReply(await open(), target(tiny), { compaction: true });
    expect(tiny.requests).toHaveLength(1);
    expect(stuck.chat.body.messages.at(-1)!.meta?.status).toBe("error");
  });

  it("leaves out the oldest tool rounds on a retry when clearing results isn't enough", async () => {
    fs.files.set(KEY, ordinary(1, 10));
    // The calls themselves are big, and results this short are not worth clearing.
    const host: ToolHost = {
      definitions: () => [{ name: "read_note", description: "", inputSchema: { type: "object" } }],
      execute: async () => ({ status: "ok", result: "ok" }),
    };
    const tooLong = new ProviderError("context_length", "too long", { provider: "p1" });
    const calls = Array.from({ length: 5 }, (_, i) =>
      toolCallReply([{ id: `c${i}`, name: "read_note", input: { n: i, q: "x".repeat(2500) } }]),
    );
    const provider = new MockProvider({
      scripts: [...calls, [{ type: "error", error: tooLong }], textReply("Done.")],
    });
    const done = await streamReply(await open(), target(provider), {
      compaction: true,
      tools: host,
    });
    expect(done.chat.body.messages.at(-1)!.meta?.status).toBe("complete");
    const refused = provider.requests[5]!.messages;
    const retried = provider.requests[6]!.messages;
    expect(retried.length).toBeLessThan(refused.length);
    expect(retried[0]!.role).toBe("user");
    // Still alternating, and ending with the newest tool result.
    expect(retried.every((m, i) => m.role === (i % 2 === 0 ? "user" : "assistant"))).toBe(true);
    expect(JSON.stringify(retried.at(-1))).toContain("tool_result");
  });

  it("clears older results first when the server refuses a reply full of big ones", async () => {
    fs.files.set(KEY, ordinary(1, 10));
    const host: ToolHost = {
      definitions: () => [{ name: "read_note", description: "", inputSchema: { type: "object" } }],
      execute: async () => ({ status: "ok", result: "r".repeat(3000) }),
    };
    const tooLong = new ProviderError("context_length", "too long", { provider: "p1" });
    const calls = Array.from({ length: 5 }, (_, i) =>
      toolCallReply([{ id: `c${i}`, name: "read_note", input: { n: i } }]),
    );
    const provider = new MockProvider({
      scripts: [...calls, [{ type: "error", error: tooLong }], textReply("Done.")],
    });
    const done = await streamReply(await open(), target(provider), {
      compaction: true,
      tools: host,
    });
    expect(done.chat.body.messages.at(-1)!.meta?.status).toBe("complete");
    const results = provider.requests[6]!.messages.flatMap((m) =>
      m.content.filter((b) => b.type === "tool_result"),
    ) as { content: string }[];
    expect(results.at(-1)!.content).toHaveLength(3000);
    // Only as many are cleared as it takes to fit, oldest first.
    expect(results.slice(0, 3).every((r) => r.content.startsWith("[Cleared"))).toBe(true);
  });

  it("clears old tool results as a long tool loop goes on", async () => {
    fs.files.set(KEY, ordinary(1, 10));
    const big = "r".repeat(6000);
    const host: ToolHost = {
      definitions: () => [{ name: "read_note", description: "", inputSchema: { type: "object" } }],
      execute: async () => ({ status: "ok", result: big }),
    };
    const calls = Array.from({ length: 7 }, (_, i) =>
      toolCallReply([{ id: `c${i}`, name: "read_note", input: { n: i } }]),
    );
    const provider = new MockProvider({ scripts: [...calls, textReply("Done.")] });
    const done = await streamReply(await open(), target(provider, 3000), {
      compaction: true,
      tools: host,
    });
    expect(done.chat.body.messages.at(-1)!.meta?.status).toBe("complete");
    const last = provider.requests.at(-1)!;
    const results = last.messages.flatMap((m) =>
      m.content.filter((b) => b.type === "tool_result"),
    ) as { content: string }[];
    expect(results).toHaveLength(7);
    // The newest four stay whole; older ones become a short note.
    expect(results.slice(-4).every((r) => r.content === big)).toBe(true);
    expect(results.slice(0, 3).every((r) => r.content.startsWith("[Cleared to save space"))).toBe(
      true,
    );
    // The chat file keeps every result.
    const saved = parseChat(fs.files.get(KEY)!).chat.body.messages.at(-1)!;
    expect(JSON.stringify(saved.parts)).not.toContain("Cleared to save space");
  });
});
