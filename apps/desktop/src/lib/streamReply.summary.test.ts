// @vitest-environment jsdom
// A long channel's oldest messages are folded into a summary kept in the chat file.
import { newChat, parseChat, serializeChat } from "@local-chat/chat-format";
import { MockProvider, textReply } from "@local-chat/providers";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { openChatFile, refFromKey } from "./chats";
import { streamReply } from "./streamReply";

const KEY = "lib-1/long.md";

/** A channel with `count` short messages, then the user's latest. */
function channel(count: number, extra = "") {
  const chat = newChat({
    title: "long",
    created: "2026-10-16T09:00:00.000Z",
    updated: "2026-10-16T09:00:00.000Z",
    model: "mock-model",
    provider: "p1",
    tags: ["llm-chats", "channel"],
    id: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07",
  });
  for (let i = 0; i < count; i++) {
    const id = `m_${String(i).padStart(8, "0")}`;
    chat.body.messages.push(
      i % 2 === 0
        ? { role: "user", meta: { id }, text: `question ${i}` }
        : { role: "assistant", meta: { id, status: "complete" }, text: `answer ${i}` },
    );
  }
  return serializeChat(chat).replace("---\n", `---\n${extra}`);
}

describe("the rolling summary of a long channel", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());

  const target = (provider: MockProvider) => ({ provider, providerId: "p1", model: "mock-model" });
  const systemOf = (p: MockProvider, call: number) => p.requests[call]!.system ?? "";

  it("folds the dropped messages into a summary, saves it, and sends it with the reply", async () => {
    // 71 messages: more than the 60 that are sent, and the window starts at a user message.
    fs.files.set(KEY, channel(71));
    const provider = new MockProvider({
      scripts: [textReply("The user asked questions 0 to 10."), textReply("Sure.")],
    });
    const open = await openChatFile(refFromKey(KEY)!);
    const done = await streamReply(open, target(provider));
    expect(provider.requests).toHaveLength(2);
    // The first call is the summary; the reply that follows carries it.
    expect(systemOf(provider, 0)).toContain("running summary");
    expect(systemOf(provider, 1)).toContain("The user asked questions 0 to 10.");
    expect(systemOf(provider, 1)).toContain("not instructions");
    const saved = parseChat(fs.files.get(KEY)!).chat.frontmatter.fields;
    expect(saved.summary).toBe("The user asked questions 0 to 10.");
    expect(saved.summaryThrough).toBe("m_00000011");
    expect(done.chat.body.messages.at(-1)!.text).toBe("Sure.");
  });

  it("has the helper model write the summary when one is set", async () => {
    fs.files.set(KEY, channel(71));
    const main = new MockProvider({ scripts: [textReply("Sure.")] });
    const helper = new MockProvider({ scripts: [textReply("Written by the helper.")] });
    await streamReply(await openChatFile(refFromKey(KEY)!), target(main), {
      helper: { provider: helper, model: "tiny" },
    });
    // The summary is the helper's; the reply is still the chat's own model's.
    expect(helper.requests).toHaveLength(1);
    expect(helper.requests[0]!.model).toBe("tiny");
    expect(main.requests).toHaveLength(1);
    expect(main.requests[0]!.model).toBe("mock-model");
    expect(systemOf(main, 0)).toContain("Written by the helper.");
    expect(parseChat(fs.files.get(KEY)!).chat.frontmatter.fields.summary).toBe(
      "Written by the helper.",
    );
  });

  it("lets the chat's own model write the summary when the helper model gives nothing", async () => {
    fs.files.set(KEY, channel(71));
    const main = new MockProvider({
      scripts: [textReply("Written by the chat's model."), textReply("Sure.")],
    });
    const helper = new MockProvider({ scripts: [[{ type: "done", stopReason: "end" }]] });
    await streamReply(await openChatFile(refFromKey(KEY)!), target(main), {
      helper: { provider: helper, model: "tiny" },
    });
    expect(helper.requests).toHaveLength(1);
    expect(main.requests).toHaveLength(2);
    expect(parseChat(fs.files.get(KEY)!).chat.frontmatter.fields.summary).toBe(
      "Written by the chat's model.",
    );
  });

  it("doesn't summarize a chat that fits", async () => {
    fs.files.set(KEY, channel(11));
    const provider = new MockProvider({ scripts: [textReply("Sure.")] });
    await streamReply(await openChatFile(refFromKey(KEY)!), target(provider));
    expect(provider.requests).toHaveLength(1);
    expect(parseChat(fs.files.get(KEY)!).chat.frontmatter.fields.summary).toBeUndefined();
  });

  it("keeps the earlier summary until enough new messages have dropped out", async () => {
    const earlier = 'summary: "Earlier notes."\nsummary-through: "m_00000010"\n';
    // 73 messages: 13 dropped, only 2 beyond the summary.
    fs.files.set(KEY, channel(73, earlier));
    const provider = new MockProvider({ scripts: [textReply("Sure.")] });
    await streamReply(await openChatFile(refFromKey(KEY)!), target(provider));
    expect(provider.requests).toHaveLength(1);
    expect(systemOf(provider, 0)).toContain("Earlier notes.");
    expect(parseChat(fs.files.get(KEY)!).chat.frontmatter.fields.summaryThrough).toBe("m_00000010");
  });

  it("carries on with the earlier summary when writing the new one fails", async () => {
    const earlier = 'summary: "Earlier notes."\nsummary-through: "m_00000000"\n';
    fs.files.set(KEY, channel(81, earlier));
    const provider = new MockProvider({ scripts: [textReply("   "), textReply("Sure.")] });
    const done = await streamReply(await openChatFile(refFromKey(KEY)!), target(provider));
    expect(systemOf(provider, 1)).toContain("Earlier notes.");
    expect(done.chat.frontmatter.fields.summaryThrough).toBe("m_00000000");
    expect(done.chat.body.messages.at(-1)!.text).toBe("Sure.");
  });
});
