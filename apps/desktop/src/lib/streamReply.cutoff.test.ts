// @vitest-environment jsdom
// A reply that hit the length limit is continued, and an empty one is retried, instead of being
// saved as a finished answer.
import { parseChat } from "@local-chat/chat-format";
import {
  MockProvider,
  textReply,
  toolCallReply,
  type ChatRequest,
  type MockScript,
} from "@local-chat/providers";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { createChatFile } from "./chats";
import { CUT_OFF_ERROR, EMPTY_REPLY_ERROR, streamReply } from "./streamReply";

const cut = (text: string) => [
  { type: "text" as const, text },
  { type: "done" as const, stopReason: "max_tokens" as const },
];
const empty = [{ type: "done" as const, stopReason: "end" as const }];

describe("cut-off and empty replies", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());
  const run = async (scripts: MockScript[]) => {
    const open = await createChatFile("lib-1", { firstMessage: "Write it" });
    const provider = new MockProvider({ scripts });
    await streamReply(open, { provider, providerId: "p-1", model: "m" }, { saveEveryMs: 0 });
    const last = parseChat(
      fs.files.get(`${open.ref.libraryId}/${open.ref.path}`)!,
    ).chat.body.messages.at(-1)!;
    return { last, provider };
  };

  it("asks the model to carry on and joins the text", async () => {
    const seen: ChatRequest[] = [];
    const { last } = await run([
      (r) => (seen.push(r), cut("Once upon a ")),
      (r) => (seen.push(r), textReply("time.")),
    ]);
    expect(last).toMatchObject({ meta: { status: "complete" }, text: "Once upon a time." });
    const second = seen[1]!.messages;
    expect(second.at(-2)).toMatchObject({ role: "assistant" });
    expect(JSON.stringify(second.at(-1))).toContain("cut off");
  });

  it("gives up with an error after three continues, keeping the text", async () => {
    const { last } = await run([cut("a"), cut("b"), cut("c"), cut("d")]);
    expect(last).toMatchObject({ meta: { status: "error", error: CUT_OFF_ERROR }, text: "abcd" });
  });

  it("retries an empty reply", async () => {
    const { last } = await run([empty, textReply("Here you go.")]);
    expect(last).toMatchObject({ meta: { status: "complete" }, text: "Here you go." });
  });

  it("reports an empty reply that stays empty", async () => {
    const { last } = await run([empty, empty, empty]);
    expect(last).toMatchObject({ meta: { status: "error", error: EMPTY_REPLY_ERROR } });
  });
});

describe("a provider that ran its own tools", () => {
  it("is not asked again when its step had no text", async () => {
    const fs = fakeFs();
    void fs;
    const open = await createChatFile("lib-1", { firstMessage: "Add a task" });
    let calls = 0;
    const provider = new MockProvider({
      scripts: [
        () => (
          calls++,
          [
            { type: "tool_started", id: "t1", name: "add_task", input: { title: "x" } },
            { type: "tool_finished", id: "t1", status: "ok", result: "done" },
            { type: "done", stopReason: "end" },
          ]
        ),
      ],
    });
    await streamReply(open, { provider, providerId: "p-1", model: "m" }, { saveEveryMs: 0 });
    expect(calls).toBe(1);
  });
});

describe("repeated calls", () => {
  it("stops running an exact call that keeps giving the same result", async () => {
    const fs = fakeFs();
    void fs;
    const open = await createChatFile("lib-1", { firstMessage: "Keep checking" });
    const call = (id: string) => toolCallReply([{ id, name: "lookup", input: { q: "same" } }]);
    const provider = new MockProvider({
      scripts: [call("c1"), call("c2"), call("c3"), textReply("Giving up on that.")],
    });
    let ran = 0;
    const tools = {
      definitions: async () => [
        { name: "lookup", description: "x", inputSchema: { type: "object", properties: {} } },
      ],
      execute: async () => (ran++, { status: "ok" as const, result: "nothing new" }),
    };
    await streamReply(
      open,
      { provider, providerId: "p-1", model: "m" },
      {
        saveEveryMs: 0,
        tools,
      },
    );
    expect(ran).toBe(2);
    expect(JSON.stringify(provider.requests[3]!.messages.at(-1))).toContain("not run again");
  });

  it("lets a call run again when its result changes", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Poll it" });
    const call = (id: string) => toolCallReply([{ id, name: "lookup", input: { q: "s" } }]);
    const provider = new MockProvider({
      scripts: [call("c1"), call("c2"), call("c3"), textReply("done")],
    });
    let ran = 0;
    const tools = {
      definitions: async () => [
        { name: "lookup", description: "x", inputSchema: { type: "object", properties: {} } },
      ],
      execute: async () => ({ status: "ok" as const, result: `state ${++ran}` }),
    };
    await streamReply(open, { provider, providerId: "p-1", model: "m" }, { saveEveryMs: 0, tools });
    expect(ran).toBe(3);
  });
});

describe("the model's reasoning in a tool loop", () => {
  it("goes back to the model with its tool calls", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Look it up" });
    const thought = {
      type: "thinking" as const,
      text: "I should look it up.",
      field: "reasoning_content" as const,
    };
    const provider = new MockProvider({
      scripts: [
        [
          { type: "thinking", block: thought },
          { type: "tool_call", id: "c1", name: "lookup", input: { q: "a" } },
          { type: "done", stopReason: "tool_calls" },
        ],
        textReply("It is 42."),
      ],
    });
    const tools = {
      definitions: async () => [
        { name: "lookup", description: "x", inputSchema: { type: "object", properties: {} } },
      ],
      execute: async () => ({ status: "ok" as const, result: "42" }),
    };
    await streamReply(open, { provider, providerId: "p-1", model: "m" }, { saveEveryMs: 0, tools });
    const second = provider.requests[1]!.messages;
    const assistant = second.find((m) => m.role === "assistant")!;
    expect(assistant.content[0]).toMatchObject({ type: "thinking", text: "I should look it up." });
    expect(assistant.content[1]).toMatchObject({ type: "tool_call", id: "c1" });
  });
});

describe("polling, the step limit and long reasoning", () => {
  const defs = [{ name: "process_read", description: "x", inputSchema: { type: "object" } }];

  it("lets a status-checking tool repeat with the same result", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Wait for it" });
    const call = (id: string) => toolCallReply([{ id, name: "process_read", input: {} }]);
    const provider = new MockProvider({
      scripts: [call("c1"), call("c2"), call("c3"), call("c4"), textReply("Done.")],
    });
    let ran = 0;
    await streamReply(
      open,
      { provider, providerId: "p-1", model: "m" },
      {
        saveEveryMs: 0,
        tools: {
          definitions: async () => defs,
          execute: async () => (ran++, { status: "ok" as const, result: "still running" }),
        },
      },
    );
    expect(ran).toBe(4);
  });

  it("ignores tool calls made in the step-limit summary request", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Loop" });
    const provider = new MockProvider({
      scripts: [
        toolCallReply([{ id: "c1", name: "process_read", input: { n: 1 } }]),
        toolCallReply([{ id: "c2", name: "process_read", input: { n: 2 } }]),
      ],
    });
    let ran = 0;
    await streamReply(
      open,
      { provider, providerId: "p-1", model: "m" },
      {
        saveEveryMs: 0,
        maxToolSteps: 1,
        tools: {
          definitions: async () => defs,
          execute: async () => (ran++, { status: "ok" as const, result: "x" }),
        },
      },
    );
    expect(ran).toBe(1);
    expect(provider.requests).toHaveLength(2);
  });

  it("trims very long unsigned reasoning before sending it back", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Think" });
    const provider = new MockProvider({
      scripts: [
        [
          {
            type: "thinking",
            block: { type: "thinking", text: "x".repeat(20000), field: "reasoning_content" },
          },
          { type: "tool_call", id: "c1", name: "process_read", input: {} },
          { type: "done", stopReason: "tool_calls" },
        ],
        textReply("ok"),
      ],
    });
    await streamReply(
      open,
      { provider, providerId: "p-1", model: "m" },
      {
        saveEveryMs: 0,
        tools: {
          definitions: async () => defs,
          execute: async () => ({ status: "ok" as const, result: "x" }),
        },
      },
    );
    const block = provider.requests[1]!.messages.find((m) => m.role === "assistant")!
      .content[0] as {
      text: string;
    };
    expect(block.text.length).toBe(8000);
  });
});
