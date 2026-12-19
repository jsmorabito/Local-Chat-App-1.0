// @vitest-environment jsdom
// Streaming a reply into the chat file (task 3.4b), with the scripted mock provider.
import { parseChat } from "@local-chat/chat-format";
import { MockProvider, ProviderError, textReply } from "@local-chat/providers";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { createChatFile, keyOf, type OpenChat } from "./chats";
import { isStreaming, startStream, stopStream, subscribe } from "./streams";
import { streamReply, toProviderMessages } from "./streamReply";

const onDisk = (fs: FakeFs, open: OpenChat) =>
  parseChat(fs.files.get(`${open.ref.libraryId}/${open.ref.path}`)!).chat;
const lastMessage = (fs: FakeFs, open: OpenChat) => onDisk(fs, open).body.messages.at(-1)!;

/** A gate a mock script waits on. */
function gate() {
  let open: () => void = () => {};
  const until = new Promise<void>((r) => (open = r));
  return { until, open: () => open() };
}

// Built at runtime so the source holds no token-shaped string.
const SECRET =
  "ghp_" +
  Array.from({ length: 36 }, (_, i) => "aZ3kQ9xM"[i % 8]! + (i % 10))
    .join("")
    .slice(0, 36);

describe("streaming a reply", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());

  it("saves the reply while it arrives and marks it complete at the end", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "How many stages?" });
    const half = gate();
    const provider = new MockProvider({
      scripts: [
        [
          { type: "text", text: "Three " },
          { type: "wait", until: half.until },
          ...textReply("stages."),
        ],
      ],
    });
    const done = streamReply(
      open,
      { provider, providerId: "p1", model: "gpt-4.1" },
      { saveEveryMs: 0 },
    );
    await new Promise((r) => setTimeout(r, 10));
    // Mid-stream, the file already holds the partial reply marked as streaming.
    expect(lastMessage(fs, open)).toMatchObject({
      role: "assistant",
      text: "Three ",
      meta: { status: "streaming" },
    });
    half.open();
    const final = await done;
    const reply = lastMessage(fs, final);
    expect(reply.text).toBe("Three stages.");
    expect(reply.meta).toMatchObject({ status: "complete", model: "gpt-4.1", provider: "p1" });
    expect(reply.modelLabel).toBe("gpt-4.1");
    expect(onDisk(fs, final).frontmatter.fields).toMatchObject({
      model: "gpt-4.1",
      provider: "p1",
    });
  });

  it("keeps the partial text and marks it cancelled when stopped", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Tell me a long story" });
    const never = gate();
    const provider = new MockProvider({
      scripts: [
        [
          { type: "text", text: "Once upon" },
          { type: "wait", until: never.until },
        ],
      ],
    });
    const controller = new AbortController();
    const done = streamReply(
      open,
      { provider, providerId: "p1", model: "m" },
      { signal: controller.signal },
    );
    await new Promise((r) => setTimeout(r, 10));
    controller.abort();
    const final = await done;
    expect(lastMessage(fs, final)).toMatchObject({
      text: "Once upon",
      meta: { status: "cancelled" },
    });
  });

  it("records provider errors and refusals on the message", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Hi" });
    const provider = new MockProvider({
      scripts: [
        [
          {
            type: "error",
            error: new ProviderError("rate_limit", "openai: too many requests", {
              provider: "openai",
            }),
          },
        ],
        [{ type: "done", stopReason: "refusal" }],
      ],
    });
    let final = await streamReply(open, { provider, providerId: "p1", model: "m" });
    expect(lastMessage(fs, final).meta).toMatchObject({
      status: "error",
      error: "openai: too many requests",
    });
    final = await streamReply(final, { provider, providerId: "p1", model: "m" });
    expect(lastMessage(fs, final).meta).toMatchObject({
      status: "error",
      error: "The model declined to answer.",
    });
  });

  it("sends only finished messages, the system prompt, and redacted secrets", async () => {
    const open = await createChatFile("lib-1", { firstMessage: `My token is ${SECRET}` });
    open.chat.body.messages.push(
      { role: "assistant", meta: { id: "m_00000001", status: "cancelled" }, text: "Partial" },
      { role: "assistant", meta: { id: "m_00000002", status: "streaming" }, text: "Interrupted" },
      { role: "assistant", meta: { id: "m_00000003", status: "error" }, text: "" },
      { role: "user", meta: { id: "m_00000004" }, text: "Again?" },
    );
    const provider = new MockProvider({ scripts: [textReply("OK")] });
    await streamReply(
      open,
      { provider, providerId: "p1", model: "m" },
      { defaultSystemPrompt: "Be brief." },
    );
    const sent = provider.requests[0]!;
    expect(sent.system).toBe("Be brief.");
    const texts = sent.messages.map((m) => (m.content[0] as { text: string }).text);
    expect(texts).toHaveLength(2);
    expect(texts[0]).not.toContain(SECRET);
    expect(texts[1]).toBe("Again?");
    // The chat file itself keeps what the user typed.
    expect(JSON.stringify(fs.files.get(`lib-1/${open.ref.path}`))).toContain(SECRET);
  });

  it("uses the chat's own system prompt over the default", () => {
    const { chat } = parseChat('---\ntype: Chat\nsystem-prompt: "Pirate"\n---\n\n## User\n\nHi\n');
    expect(chat.frontmatter.fields.systemPrompt).toBe("Pirate");
    expect(toProviderMessages(chat)).toHaveLength(1);
  });

  it("keeps a message added in Obsidian while the reply streams", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Hi" });
    const half = gate();
    const provider = new MockProvider({
      scripts: [
        [{ type: "text", text: "Hel" }, { type: "wait", until: half.until }, ...textReply("lo")],
      ],
    });
    const done = streamReply(open, { provider, providerId: "p1", model: "m" }, { saveEveryMs: 0 });
    await new Promise((r) => setTimeout(r, 10));
    const key = `lib-1/${open.ref.path}`;
    fs.files.set(key, fs.files.get(key)!.trimEnd() + "\n\n## User\n\nAdded in Obsidian\n");
    half.open();
    const final = await done;
    const texts = onDisk(fs, final).body.messages.map((m) => m.text);
    expect(texts).toContain("Added in Obsidian");
    expect(texts).toContain("Hello");
  });
});

describe("stream registry", () => {
  beforeEach(() => fakeFs());
  afterEach(() => clearMocks());

  it("lets a view follow and stop a reply started elsewhere", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Hi" });
    const key = keyOf(open.ref);
    const never = gate();
    const provider = new MockProvider({
      scripts: [
        [
          { type: "text", text: "Partial" },
          { type: "wait", until: never.until },
        ],
      ],
    });
    const finished = startStream(key, open, { provider, providerId: "p1", model: "m" });
    expect(isStreaming(key)).toBe(true);
    expect(() => startStream(key, open, { provider, providerId: "p1", model: "m" })).toThrow(
      /already/,
    );
    await new Promise((r) => setTimeout(r, 10));
    const seen: { text: string; done: boolean }[] = [];
    const stop = subscribe(key, (o, done) =>
      seen.push({ text: o.chat.body.messages.at(-1)!.text, done }),
    );
    expect(seen[0]).toEqual({ text: "Partial", done: false });
    stopStream(key);
    const final = await finished;
    expect(final.chat.body.messages.at(-1)!.meta?.status).toBe("cancelled");
    expect(seen.at(-1)!.done).toBe(true);
    expect(isStreaming(key)).toBe(false);
    stop();
  });
});

describe("tools a provider ran itself", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());

  describe("a tool call the model wrote out as text", () => {
    const fake =
      'I\'ll add that now.\n\n<tool_call>{"name": "create_task", "parameters": {"title": "Follow up"}}</tool_call>\n\nI\'ve added the task.';
    const host = (offered: boolean) => ({
      definitions: async () =>
        offered ? [{ name: "create_task", description: "", inputSchema: { type: "object" } }] : [],
      execute: async () => ({ status: "ok" as const }),
    });

    it("is marked failed when tools were on offer and none ran, and keeps its text", async () => {
      const open = await createChatFile("lib-1", { firstMessage: "Add a task" });
      const provider = new MockProvider({ scripts: [textReply(fake)] });
      const final = await streamReply(
        open,
        { provider, providerId: "p1", model: "sonnet" },
        { saveEveryMs: 0, tools: host(true) },
      );
      const reply = lastMessage(fs, final);
      expect(reply.meta).toMatchObject({ status: "error" });
      expect(reply.meta?.error).toMatch(/nothing ran/);
      expect(reply.text).toContain("I've added the task.");
      // The failed reply isn't sent back to the model on the next turn.
      expect(toProviderMessages(onDisk(fs, final)).map((m) => m.role)).toEqual(["user"]);
    });

    it("is left alone when a tool really ran in the same reply", async () => {
      const open = await createChatFile("lib-1", { firstMessage: "Add a task" });
      const provider = new MockProvider({
        scripts: [
          [
            { type: "tool_started", id: "t1", name: "create_task", input: {} },
            { type: "tool_finished", id: "t1", status: "ok", result: "Created" },
            { type: "text", text: "Done. (The format is <tool_call>…</tool_call>.)" },
            { type: "done", stopReason: "end" },
          ],
        ],
      });
      const final = await streamReply(
        open,
        { provider, providerId: "p1", model: "sonnet" },
        { saveEveryMs: 0, tools: host(true) },
      );
      expect(lastMessage(fs, final).meta).toMatchObject({ status: "complete" });
    });

    it("is left alone in a chat with no tools, where it may just be talk about the format", async () => {
      const open = await createChatFile("lib-1", {
        firstMessage: "What does a tool call look like?",
      });
      const provider = new MockProvider({ scripts: [textReply(fake)] });
      const final = await streamReply(
        open,
        { provider, providerId: "p1", model: "sonnet" },
        { saveEveryMs: 0, tools: host(false) },
      );
      expect(lastMessage(fs, final).meta).toMatchObject({ status: "complete" });
    });
  });

  it("records tools the provider ran itself as tool parts, without running them", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Make a task" });
    const provider = new MockProvider({
      scripts: [
        [
          { type: "text", text: "On it. " },
          { type: "tool_started", id: "t1", name: "create_issue", input: { title: "Test" } },
          { type: "tool_finished", id: "t1", status: "ok", result: "Created TSK-1" },
          { type: "tool_started", id: "t2", name: "edit_note", input: { path: "a.md" } },
          { type: "tool_finished", id: "t2", status: "denied", reason: "not now" },
          { type: "text", text: "Done." },
          { type: "done", stopReason: "end" },
        ],
      ],
    });
    let executed = 0;
    const final = await streamReply(
      open,
      { provider, providerId: "p1", model: "sonnet" },
      {
        saveEveryMs: 0,
        // If the app ran these itself it would call this; the provider already did.
        tools: {
          definitions: async () => [],
          execute: async () => {
            executed++;
            return { status: "ok" };
          },
        },
      },
    );
    expect(executed).toBe(0);
    const reply = lastMessage(fs, final);
    expect(reply.meta).toMatchObject({ status: "complete" });
    const parts = reply.parts ?? [];
    expect(parts.map((p) => p.type)).toEqual(["text", "tool", "tool", "text"]);
    const tools = parts.filter((p) => p.type === "tool");
    expect(tools[0]).toMatchObject({
      name: "create_issue",
      input: { title: "Test" },
      result: "Created TSK-1",
      meta: { id: "t1", status: "ok" },
    });
    expect(tools[1]).toMatchObject({
      name: "edit_note",
      meta: { id: "t2", status: "denied", reason: "not now" },
    });
    expect(reply.text).toContain("On it.");
  });

  it("hides secrets in a tool result the provider ran itself, as it does for any other", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Look it up" });
    const provider = new MockProvider({
      scripts: [
        [
          { type: "tool_started", id: "t1", name: "read_note", input: {} },
          { type: "tool_finished", id: "t1", status: "ok", result: `token ${SECRET}` },
          { type: "done", stopReason: "end" },
        ],
      ],
    });
    const final = await streamReply(
      open,
      { provider, providerId: "p1", model: "sonnet" },
      { saveEveryMs: 0, redaction: { categories: {} } },
    );
    const text = fs.files.get(`${final.ref.libraryId}/${final.ref.path}`)!;
    expect(text).not.toContain(SECRET);
  });

  it("records a tool once even if the provider reports it again", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Go" });
    const provider = new MockProvider({
      scripts: [
        [
          { type: "tool_started", id: "t1", name: "create_issue", input: { title: "A" } },
          // The same call told again, and its result twice: still one call, finished once.
          { type: "tool_started", id: "t1", name: "create_issue", input: { title: "A" } },
          { type: "tool_finished", id: "t1", status: "ok", result: "first" },
          { type: "tool_finished", id: "t1", status: "error", result: "second" },
          { type: "done", stopReason: "end" },
        ],
      ],
    });
    const final = await streamReply(
      open,
      { provider, providerId: "p1", model: "sonnet" },
      { saveEveryMs: 0 },
    );
    const parts = lastMessage(fs, final).parts ?? [];
    expect(parts.filter((p) => p.type === "tool")).toHaveLength(1);
    expect(parts[0]).toMatchObject({ result: "first", meta: { status: "ok" } });
  });

  it("fills in a call's input when it is told again after it began without one", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Go" });
    const provider = new MockProvider({
      scripts: [
        [
          { type: "tool_started", id: "t1", name: "create_issue", input: {} },
          { type: "tool_started", id: "t1", name: "create_issue", input: { title: "Big" } },
          { type: "tool_finished", id: "t1", status: "ok", result: "ok" },
          { type: "done", stopReason: "end" },
        ],
      ],
    });
    const final = await streamReply(
      open,
      { provider, providerId: "p1", model: "sonnet" },
      { saveEveryMs: 0 },
    );
    const parts = lastMessage(fs, final).parts ?? [];
    expect(parts.filter((p) => p.type === "tool")).toHaveLength(1);
    expect(parts[0]).toMatchObject({ input: { title: "Big" }, meta: { status: "ok" } });
  });
});
