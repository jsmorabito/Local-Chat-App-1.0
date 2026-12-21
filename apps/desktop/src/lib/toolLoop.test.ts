// @vitest-environment jsdom
// The tool-calling loop (task 5.1), with the scripted mock provider and an in-memory file system.
import { parseChat, type ToolPart } from "@local-chat/chat-format";
import { MockProvider, textReply, toolCallReply, type ChatRequest } from "@local-chat/providers";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pluginLoad } from "../../../../scripts/lib/plugin-parser";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { FAKE_GITHUB_TOKEN } from "../test-support/secrets";
import { expandToolTurn } from "./attachmentContent";
import { appendUserMessage, createChatFile, type OpenChat } from "./chats";
import { streamReply } from "./streamReply";
import { LOAD_TOOLS, onDemandTools } from "./toolCatalog";
import {
  TOOL_RESULTS_NOTE,
  WEAKER_TOOL_USE_GUIDANCE,
  WORK_GUIDANCE,
  modelSteering,
  withToolNote,
  type ToolCallRequest,
  type ToolHost,
  type ToolOutcome,
} from "./tools";

const LOOKUP = {
  name: "lookup",
  description: "Look something up",
  inputSchema: { type: "object", properties: { q: { type: "string" } } },
};

function host(
  run: (call: ToolCallRequest, signal?: AbortSignal) => Promise<ToolOutcome> | ToolOutcome,
) {
  const calls: ToolCallRequest[] = [];
  const h: ToolHost = {
    definitions: () => [LOOKUP],
    execute: async (call, signal) => {
      calls.push(call);
      return run(call, signal);
    },
  };
  return { host: h, calls };
}

const onDisk = (fs: FakeFs, o: OpenChat) => fs.files.get(`${o.ref.libraryId}/${o.ref.path}`)!;
const reply = (fs: FakeFs, o: OpenChat) => parseChat(onDisk(fs, o)).chat.body.messages.at(-1)!;
const tools = (fs: FakeFs, o: OpenChat) =>
  (reply(fs, o).parts ?? []).filter((p): p is ToolPart => p.type === "tool");
const target = (provider: MockProvider) => ({ provider, providerId: "p-1", model: "m" });

describe("the tool guidance", () => {
  it("puts how to work, then the results note, after the system prompt, or stands alone", () => {
    expect(withToolNote("Be brief.")).toBe(`Be brief.\n\n${WORK_GUIDANCE}\n\n${TOOL_RESULTS_NOTE}`);
    expect(withToolNote(undefined)).toBe(`${WORK_GUIDANCE}\n\n${TOOL_RESULTS_NOTE}`);
    expect(TOOL_RESULTS_NOTE).toMatch(/doesn't see tool results/);
  });

  it("adds steering only for models that need it", () => {
    for (const m of ["gpt-4.1", "openai/gpt-5", "gemini-2.5-pro", "deepseek-chat", "qwen3-32b"])
      expect(modelSteering(m)).toBe(WEAKER_TOOL_USE_GUIDANCE);
    for (const m of ["claude-sonnet-5-5", "claude-opus-5-5", "m", ""])
      expect(modelSteering(m)).toBe("");
    expect(modelSteering(undefined)).toBe("");
    expect(withToolNote("Hi", "gpt-4.1")).toBe(
      `Hi\n\n${WORK_GUIDANCE}\n\n${WEAKER_TOOL_USE_GUIDANCE}\n\n${TOOL_RESULTS_NOTE}`,
    );
  });

  it("names no tool, so it holds for whichever tools are on offer", () => {
    expect(WORK_GUIDANCE).not.toMatch(/read_note|edit_note|run_command|web_search/);
  });
});

describe("the tool loop", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());

  it("offers a tool to the model only after it loads it, when tools load on demand", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Look up apollo" });
    const provider = new MockProvider({
      scripts: [
        toolCallReply([{ id: "c1", name: LOAD_TOOLS, input: { names: ["lookup"] } }]),
        toolCallReply([{ id: "c2", name: "lookup", input: { q: "apollo" } }]),
        textReply("Found it."),
      ],
    });
    const h = host(() => ({ status: "ok", result: "Notes/Apollo 11.md" }));
    await streamReply(open, target(provider), { tools: onDemandTools(h.host) });
    const offered = provider.requests.map((r) => r.tools?.map((t) => t.name));
    expect(offered).toEqual([[LOAD_TOOLS], [LOAD_TOOLS, "lookup"], [LOAD_TOOLS, "lookup"]]);
    // Only the real tool reached the host; load_tools is answered by the wrapper.
    expect(h.calls.map((c) => c.name)).toEqual(["lookup"]);
  });

  it("runs a call, returns the result to the model, and saves the turn per the spec", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "What's in my Apollo notes?" });
    const provider = new MockProvider({
      scripts: [
        toolCallReply([{ id: "call_1", name: "lookup", input: { q: "apollo" } }], "Let me check."),
        textReply("You have one note on Apollo 11."),
      ],
    });
    const h = host(() => ({ status: "ok", result: "Notes/Apollo 11.md" }));
    const final = await streamReply(open, target(provider), { tools: h.host });

    expect(h.calls).toEqual([{ id: "call_1", name: "lookup", input: { q: "apollo" } }]);
    expect(provider.requests[0]!.tools).toEqual([LOOKUP]);
    // The model is told the user doesn't see tool results, on every step.
    expect(provider.requests[0]!.system).toBe(withToolNote(undefined));
    expect(provider.requests[1]!.system).toBe(withToolNote(undefined));
    const second = provider.requests[1]! as ChatRequest;
    expect(second.messages.slice(-2)).toEqual([
      {
        role: "assistant",
        content: [
          { type: "text", text: "Let me check." },
          { type: "tool_call", id: "call_1", name: "lookup", input: { q: "apollo" } },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", callId: "call_1", content: "Notes/Apollo 11.md", isError: false },
        ],
      },
    ]);

    const text = onDisk(fs, final);
    expect(text).toContain("> [!tool]- lookup · ok");
    expect(text).toMatch(
      /> <!-- chat:tool \{"id":"call_1","status":"ok","time":"[^"]+","ended":"[^"]+"\} -->/,
    );
    expect(text).toContain('> {"q":"apollo"}');
    expect(text).toContain("> Notes/Apollo 11.md");
    const m = reply(fs, final);
    expect(m.meta?.status).toBe("complete");
    expect(m.parts?.map((p) => p.type)).toEqual(["text", "tool", "text"]);
    // The old plugin still sees one assistant turn, with its [!info] tool summary stripped.
    const plugin = pluginLoad(text);
    expect(plugin.messages.map((x) => x.role)).toEqual(["user", "assistant"]);
    expect(text).toContain("> [!info]- 1 tool call");
  });

  it("tells the model about a denied call and carries on", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Delete everything" });
    const provider = new MockProvider({
      scripts: [
        toolCallReply([{ id: "c1", name: "lookup", input: {} }]),
        textReply("OK, I won't."),
      ],
    });
    const h = host(() => ({ status: "denied", reason: "You said no" }));
    const final = await streamReply(open, target(provider), { tools: h.host });
    const [part] = tools(fs, final);
    expect(part!.meta).toMatchObject({ status: "denied", reason: "You said no" });
    expect(part!.result).toBeUndefined();
    expect(JSON.stringify(provider.requests[1]!.messages.at(-1))).toContain(
      "didn't allow this call: You said no",
    );
    expect(reply(fs, final).meta?.status).toBe("complete");
  });

  it("doesn't run a call whose input wasn't valid JSON", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Go" });
    const provider = new MockProvider({
      scripts: [
        [
          { type: "tool_call", id: "c1", name: "lookup", input: {}, invalidInput: '{"q": "apol' },
          { type: "done", stopReason: "tool_calls" },
        ],
        textReply("Sorry."),
      ],
    });
    const h = host(() => ({ status: "ok", result: "x" }));
    const final = await streamReply(open, target(provider), { tools: h.host });
    expect(h.calls).toEqual([]);
    expect(tools(fs, final)[0]!.meta.status).toBe("error");
    expect(tools(fs, final)[0]!.result).toContain("wasn't valid JSON");
  });

  it("stops at the step limit with a notice, and asks for a closing summary without tools", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Loop forever" });
    const provider = new MockProvider({
      scripts: [
        ...[1, 2].map((n) => toolCallReply([{ id: `c${n}`, name: "lookup", input: { n } }])),
        textReply("I looked up two things; the rest is left."),
      ],
    });
    const notices: string[] = [];
    const final = await streamReply(open, target(provider), {
      tools: host(() => ({ status: "ok", result: "again" })).host,
      maxToolSteps: 2,
      onNotice: (n) => notices.push(...n),
    });
    expect(provider.requests).toHaveLength(3);
    expect(provider.requests[1]!.tools).toBeTruthy();
    expect(provider.requests[2]!.tools).toBeTruthy();
    expect(JSON.stringify(provider.requests[2]!.messages.at(-1))).toContain("all the tool steps");
    expect(tools(fs, final)).toHaveLength(2);
    expect(
      parseChat(fs.files.get(`${final.ref.libraryId}/${final.ref.path}`)!).chat.body.messages.at(
        -1,
      )!.text,
    ).toContain("the rest is left");
    expect(notices).toEqual([
      "The reply stopped after 2 tool steps. Send a message to let it continue.",
    ]);
  });

  it("cancels while a tool runs: the call is cancelled and nothing more is sent", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Slow one" });
    const provider = new MockProvider({
      scripts: [toolCallReply([{ id: "c1", name: "lookup", input: {} }]), textReply("never")],
    });
    const controller = new AbortController();
    const h = host(
      (_call, signal) =>
        new Promise<ToolOutcome>((resolve) => {
          signal?.addEventListener("abort", () => resolve({ status: "cancelled" }));
          setTimeout(() => controller.abort(), 5);
        }),
    );
    const final = await streamReply(open, target(provider), {
      tools: h.host,
      signal: controller.signal,
    });
    expect(provider.requests).toHaveLength(1);
    expect(tools(fs, final)[0]!.meta.status).toBe("cancelled");
    expect(reply(fs, final).meta?.status).toBe("cancelled");
  });

  it("stores results redacted and capped at 64 KiB", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Read the config" });
    const provider = new MockProvider({
      scripts: [toolCallReply([{ id: "c1", name: "lookup", input: {} }]), textReply("Done.")],
    });
    const big = `token=${FAKE_GITHUB_TOKEN}\n` + "x".repeat(70 * 1024);
    const final = await streamReply(open, target(provider), {
      tools: host(() => ({ status: "ok", result: big })).host,
    });
    const [part] = tools(fs, final);
    expect(part!.meta.truncated).toBe(true);
    expect(part!.result).toMatch(/\[truncated: \d+ bytes\]$/);
    expect(onDisk(fs, final)).not.toContain(FAKE_GITHUB_TOKEN);
    expect(JSON.stringify(provider.requests[1])).not.toContain(FAKE_GITHUB_TOKEN);
  });

  it("offers no tools without a host, and ignores tool calls then", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Hi" });
    const provider = new MockProvider({
      scripts: [toolCallReply([{ id: "c1", name: "lookup", input: {} }], "Hmm")],
    });
    const final = await streamReply(open, target(provider));
    expect(provider.requests[0]!.tools).toBeUndefined();
    expect(provider.requests).toHaveLength(1);
    expect(reply(fs, final).text).toBe("Hmm");
  });

  it("sends a saved tool turn back as native calls and results in the next request", async () => {
    let open = await createChatFile("lib-1", { firstMessage: "Look it up" });
    const provider = new MockProvider({
      scripts: [
        toolCallReply([{ id: "c1", name: "lookup", input: { q: "a" } }], "Checking."),
        textReply("Found."),
        textReply("Bye."),
      ],
    });
    open = await streamReply(open, target(provider), {
      tools: host(() => ({ status: "ok", result: "r1" })).host,
    });
    open = await appendUserMessage(open, "Thanks");
    await streamReply(open, target(provider), {
      tools: host(() => ({ status: "ok", result: "unused" })).host,
    });
    const third = provider.requests[2]!.messages;
    expect(third.map((m) => [m.role, m.content.map((c) => c.type).join("+")])).toEqual([
      ["user", "text"],
      ["assistant", "text+tool_call"],
      ["user", "tool_result"],
      ["assistant", "text"],
      ["user", "text"],
    ]);
  });
});

describe("expanding a saved tool turn", () => {
  it("turns parts into assistant calls and user results, in order", () => {
    const parts: Parameters<typeof expandToolTurn>[0] = [
      { type: "text", text: "First" },
      { type: "tool", name: "a", meta: { id: "1", status: "ok" }, input: {}, result: "ra" },
      {
        type: "tool",
        name: "b",
        meta: { id: "2", status: "blocked", reason: "outside the library" },
        input: {},
      },
      { type: "text", text: "Then" },
      { type: "tool", name: "c", meta: { id: "3", status: "pending" }, input: {} },
    ];
    const out = expandToolTurn(parts);
    expect(out.map((m) => m.role)).toEqual(["assistant", "user", "assistant", "user"]);
    expect(out[1]!.content).toEqual([
      { type: "tool_result", callId: "1", content: "ra" },
      {
        type: "tool_result",
        callId: "2",
        content: "This call was blocked by a safety limit: outside the library",
        isError: true,
      },
    ]);
    expect(out[3]!.content).toEqual([
      {
        type: "tool_result",
        callId: "3",
        content: "The call was cancelled before it finished.",
        isError: true,
      },
    ]);
  });
});
