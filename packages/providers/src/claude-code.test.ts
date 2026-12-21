import { describe, expect, it } from "vitest";
import { collect } from "./stream.js";
import {
  HIDDEN_NOTE,
  ClaudeCodeProvider,
  CLAUDE_SIGN_IN_MESSAGE,
  claudeCodeError,
  renderTranscript,
  toolOutcome,
  type ClaudeCodeRun,
} from "./claude-code.js";
import type { ChatMessage } from "./types.js";

const user = (text: string): ChatMessage => ({ role: "user", content: [{ type: "text", text }] });
const bot = (text: string): ChatMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
});

async function* lines(items: string[]): AsyncGenerator<string> {
  for (const l of items) yield l;
}
const j = (o: unknown) => JSON.stringify(o);
const delta = (text: string) =>
  j({
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "text_delta", text } },
  });

function provider(output: string[], seen: ClaudeCodeRun[] = []) {
  return new ClaudeCodeProvider({
    run: (run) => {
      seen.push(run);
      return lines(output);
    },
  });
}

describe("claude code provider", () => {
  it("streams text, the model and usage, then finishes", async () => {
    const seen: ClaudeCodeRun[] = [];
    const p = provider(
      [
        j({ type: "system", subtype: "init", model: "claude-sonnet-5-5" }),
        "some progress note that isn't JSON",
        delta("Hel"),
        delta("lo"),
        j({ type: "assistant", message: { content: [{ type: "text", text: "Hello" }] } }),
        j({
          type: "result",
          is_error: false,
          result: "Hello",
          usage: {
            input_tokens: 2,
            output_tokens: 4,
            cache_read_input_tokens: 10,
            cache_creation_input_tokens: 5,
          },
        }),
      ],
      seen,
    );
    const out = await collect(
      p.stream({ model: "sonnet", system: "Be brief.", messages: [user("hi")] }),
    );
    // The whole assistant message isn't repeated on top of the streamed pieces.
    expect(out.text).toBe("Hello");
    expect(out.model).toBe("claude-sonnet-5-5");
    expect(out.stopReason).toBe("end");
    expect(out.usage).toEqual({
      inputTokens: 17,
      outputTokens: 4,
      cacheReadTokens: 10,
      cacheWriteTokens: 5,
    });
    expect(seen[0]).toMatchObject({ system: "Be brief.", prompt: "hi", model: "sonnet" });
  });

  it("falls back to the whole message when no partial pieces arrive", async () => {
    const p = provider([
      j({ type: "assistant", message: { content: [{ type: "text", text: "Whole" }] } }),
      j({ type: "result", is_error: false, result: "Whole" }),
    ]);
    expect((await collect(p.stream({ model: "", messages: [user("x")] }))).text).toBe("Whole");
  });

  it("turns Claude Code's errors into the app's kinds", async () => {
    const login = provider([
      j({ type: "result", is_error: true, result: "Not logged in · Please run /login" }),
    ]);
    await expect(collect(login.stream({ model: "", messages: [user("x")] }))).rejects.toMatchObject(
      {
        kind: "auth",
      },
    );
    expect(claudeCodeError("5-hour usage limit reached").kind).toBe("rate_limit");
    expect(claudeCodeError("spawn claude ENOENT").kind).toBe("not_found");
    expect(claudeCodeError("something odd").kind).toBe("server");
  });

  it("recognises a revoked or expired sign-in and shows it once", async () => {
    const text = "Failed to authenticate. API Error: 401 OAuth access token has been revoked.";
    expect(claudeCodeError(text)).toMatchObject({ kind: "auth" });
    expect(claudeCodeError(text).message.startsWith(CLAUDE_SIGN_IN_MESSAGE)).toBe(true);
    // Claude Code also makes the same text up as a reply; only the error is kept.
    const p = provider([
      j({
        type: "assistant",
        isApiErrorMessage: true,
        message: { content: [{ type: "text", text }] },
      }),
      j({ type: "result", is_error: true, result: text }),
    ]);
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const e of p.stream({ model: "", messages: [user("x")] })) {
          if (e.type === "text") seen.push(e.text);
        }
      })(),
    ).rejects.toMatchObject({ kind: "auth" });
    expect(seen).toEqual([]);
  });

  it("keeps a normal reply that only mentions an auth error", async () => {
    const text =
      "A 401 Unauthorized means the token is bad; authentication failed errors are the same.";
    const p = provider([
      j({ type: "assistant", message: { content: [{ type: "text", text }] } }),
      j({ type: "result", is_error: false, result: text }),
    ]);
    expect((await collect(p.stream({ model: "", messages: [user("x")] }))).text).toBe(text);
  });

  it("is an error if the program ends without a result", async () => {
    const p = provider([delta("partial")]);
    await expect(collect(p.stream({ model: "", messages: [user("x")] }))).rejects.toMatchObject({
      kind: "bad_response",
    });
  });

  it("is text only: no tools, no images", () => {
    const p = provider([]);
    expect(p.capabilities()).toEqual({ streaming: true, toolCalls: false, images: false });
  });

  it("offers the model aliases", async () => {
    const ids = (await provider([]).listModels()).map((m) => m.id);
    expect(ids).toEqual(["sonnet", "opus", "haiku"]);
  });

  it("writes a longer conversation out as a transcript, a single message as it is", () => {
    expect(renderTranscript([user("hi")])).toBe("hi");
    const t = renderTranscript([user("a"), bot("b"), user("c")]);
    expect(t).toContain("User: a\n\nAssistant: b\n\nUser: c");
    expect(t).toContain("Reply to the user's last message");
    expect(renderTranscript([])).toBe("");
  });

  it("stops with a cancelled result when aborted", async () => {
    const ctl = new AbortController();
    const p = new ClaudeCodeProvider({
      run: async function* () {
        yield delta("start");
        await new Promise((r) => setTimeout(r, 50));
        yield delta("never");
      },
    });
    const out = collect(
      p.stream({ model: "", messages: [user("x")], signal: ctl.signal as never }),
    );
    setTimeout(() => ctl.abort(), 10);
    const result = await out;
    expect(result.stopReason).toBe("cancelled");
    expect(result.text).toBe("start");
  });

  describe("tools", () => {
    const toolUse = (id: string, name: string, input: unknown = {}) =>
      j({
        type: "assistant",
        message: { content: [{ type: "tool_use", id, name, input }] },
      });
    const toolResult = (id: string, content: unknown, isError = false) =>
      j({
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }],
        },
      });
    const done = j({ type: "result", is_error: false, result: "" });
    const request = {
      model: "sonnet",
      messages: [user("make a task")],
      tools: [{ name: "create_issue", description: "x", inputSchema: {} }],
    };

    it("offers the chat's tools only when the request has tools and the chat says whose they are", async () => {
      const seen: ClaudeCodeRun[] = [];
      const run = (r: ClaudeCodeRun) => {
        seen.push(r);
        return lines([done]);
      };
      const withContext = new ClaudeCodeProvider({
        run,
        toolContext: () => ({ chatKey: "lib/chat.md", mode: "accept-edits" }),
      });
      await collect(withContext.stream(request));
      expect(seen[0]!.tools).toMatchObject({ chatKey: "lib/chat.md", mode: "accept-edits" });
      // A request that offers no tools, or a chat with no context, stays text only.
      await collect(withContext.stream({ ...request, tools: [] }));
      await collect(new ClaudeCodeProvider({ run }).stream(request));
      expect(seen[1]!.tools).toBeUndefined();
      expect(seen[2]!.tools).toBeUndefined();
      expect(withContext.capabilities().toolCalls).toBe(true);
      expect(new ClaudeCodeProvider({ run }).capabilities().toolCalls).toBe(false);
    });

    it("reports the tools Claude Code ran, with the app's own tool names", async () => {
      const p = provider([
        delta("Let me do that. "),
        toolUse("t1", "mcp__localchat__create_issue", { title: "Test" }),
        toolResult("t1", [{ type: "text", text: "Created TSK-1" }]),
        delta("Done."),
        done,
      ]);
      const events: unknown[] = [];
      for await (const e of p.stream(request)) events.push(e);
      expect(events).toContainEqual({
        type: "tool_started",
        id: "t1",
        name: "create_issue",
        input: { title: "Test" },
      });
      expect(events).toContainEqual({
        type: "tool_finished",
        id: "t1",
        status: "ok",
        result: "Created TSK-1",
      });
      // Order is kept: text, the tool, text.
      const kinds = (events as { type: string }[]).map((e) => e.type);
      expect(kinds.indexOf("text")).toBeLessThan(kinds.indexOf("tool_started"));
      expect(kinds.indexOf("tool_finished")).toBeLessThan(kinds.lastIndexOf("text"));
      // The tools it ran are never a request for the app to run them.
      expect(kinds).not.toContain("tool_call");
      const response = await collect(
        provider([toolUse("t1", "mcp__localchat__x"), done]).stream(request),
      );
      expect(response.toolCalls).toEqual([]);
    });

    it("shows a tool run through use_tool under its own name and input", async () => {
      const p = provider([
        toolUse("t2", "mcp__localchat__use_tool", {
          name: "mcp__Task_App__create_issue",
          input: { title: "Fix" },
        }),
        toolResult("t2", "Created TSK-2"),
        done,
      ]);
      const events: unknown[] = [];
      for await (const e of p.stream(request)) events.push(e);
      expect(events).toContainEqual({
        type: "tool_started",
        id: "t2",
        name: "mcp__Task_App__create_issue",
        input: { title: "Fix" },
      });
      // load_tools is shown as it is.
      const loads = provider([
        toolUse("t3", "mcp__localchat__load_tools", { names: ["Task App"] }),
        done,
      ]);
      const seen: unknown[] = [];
      for await (const e of loads.stream(request)) seen.push(e);
      expect(seen).toContainEqual({
        type: "tool_started",
        id: "t3",
        name: "load_tools",
        input: { names: ["Task App"] },
      });
    });

    it("shows a call as soon as the model starts writing it, then again with its input", async () => {
      const start = j({
        type: "stream_event",
        event: {
          type: "content_block_start",
          content_block: { type: "tool_use", id: "t5", name: "mcp__localchat__create_issue" },
        },
      });
      const p = provider([
        delta("Building it. "),
        start,
        toolUse("t5", "mcp__localchat__create_issue", { title: "Big" }),
        toolResult("t5", "ok"),
        done,
      ]);
      const events: unknown[] = [];
      for await (const e of p.stream(request)) events.push(e);
      const started = (events as { type: string }[]).filter((e) => e.type === "tool_started");
      expect(started).toEqual([
        { type: "tool_started", id: "t5", name: "create_issue", input: {} },
        { type: "tool_started", id: "t5", name: "create_issue", input: { title: "Big" } },
      ]);
    });

    it("takes a plain-string result and a tool the app didn't name", async () => {
      const p = provider([toolUse("t9", "SomethingElse"), toolResult("t9", "plain text"), done]);
      const events: unknown[] = [];
      for await (const e of p.stream(request)) events.push(e);
      expect(events).toContainEqual({
        type: "tool_started",
        id: "t9",
        name: "SomethingElse",
        input: {},
      });
      expect(events).toContainEqual({
        type: "tool_finished",
        id: "t9",
        status: "ok",
        result: "plain text",
      });
    });

    it("tells apart a tool you denied, one blocked by the safety rules, and one that failed", async () => {
      const p = provider([
        toolUse("a", "mcp__localchat__edit_note"),
        toolResult("a", "Denied by the user: not now", true),
        toolUse("b", "mcp__localchat__read_note"),
        toolResult("b", "Blocked by Interfacer's safety rules: it's in .obsidian", true),
        toolUse("c", "mcp__localchat__read_note"),
        toolResult("c", "No note called Foo", true),
        toolUse("d", "mcp__localchat__read_note"),
        toolResult("d", "Cancelled.", true),
        done,
      ]);
      const finished: unknown[] = [];
      for await (const e of p.stream(request)) if (e.type === "tool_finished") finished.push(e);
      expect(finished).toEqual([
        { type: "tool_finished", id: "a", status: "denied", reason: "not now" },
        { type: "tool_finished", id: "b", status: "blocked", reason: "it's in .obsidian" },
        { type: "tool_finished", id: "c", status: "error", result: "No note called Foo" },
        { type: "tool_finished", id: "d", status: "cancelled" },
      ]);
    });

    it("maps result text to a status", () => {
      expect(toolOutcome("fine", false)).toEqual({ status: "ok" });
      expect(toolOutcome("Denied by the user.", true)).toEqual({ status: "denied" });
      expect(toolOutcome("Blocked by Interfacer's safety rules.", true)).toEqual({
        status: "blocked",
      });
      expect(toolOutcome("anything else", true)).toEqual({ status: "error" });
      // Text that only looks like a denial is fine when it isn't an error.
      expect(toolOutcome("Denied by the user: quoted in a note", false)).toEqual({ status: "ok" });
    });
  });

  describe("the transcript for a later message", () => {
    const call = (id: string, name: string, input: unknown): ChatMessage => ({
      role: "assistant",
      content: [
        { type: "text", text: "On it." },
        { type: "tool_call", id, name, input },
      ],
    });
    const result = (id: string, content: string, isError = false): ChatMessage => ({
      role: "user",
      content: [{ type: "tool_result", callId: id, content, ...(isError ? { isError } : {}) }],
    });

    it("keeps what the tools did, so a follow-up can refer back to it", () => {
      const out = renderTranscript([
        user("make a task"),
        call("t1", "create_issue", { title: "Test" }),
        result("t1", '{"identifier":"TSK-8"}'),
        bot("Done."),
        user("make it high priority"),
      ]);
      expect(out).toContain("User: make a task");
      expect(out).toContain(
        '[Not shown to the user: used the create_issue tool with {"title":"Test"} -> {"identifier":"TSK-8"}]',
      );
      expect(out).toContain("User: make it high priority");
      // Tool results are marked as hidden, and the transcript says the user never saw them.
      expect(out.trimEnd().endsWith(HIDDEN_NOTE)).toBe(true);
      // The reply interrupted by the tool call reads as one assistant turn, not three.
      expect(out.match(/Assistant:/g)).toHaveLength(1);
      expect(out).toContain("On it.\n[Not shown to the user: used the create_issue");
      // The result-only message doesn't appear as an empty user turn of its own.
      expect(out.match(/User:/g)).toHaveLength(2);
    });

    it("says when a call failed or was denied, and cuts very long inputs and results", () => {
      const out = renderTranscript([
        user("x"),
        call("t1", "edit_note", { text: "a".repeat(2000) }),
        result("t1", "Denied by the user: not now", true),
        user("y"),
      ]);
      expect(out).toContain("-> failed: Denied by the user: not now]");
      expect(out).toContain("…(cut off)");
      expect(out.length).toBeLessThan(1100); // the input is cut; the rest is labels and notes
      const long = renderTranscript([
        user("x"),
        call("t2", "read_note", {}),
        result("t2", "r".repeat(5000)),
        user("y"),
      ]);
      expect(long.length).toBeLessThan(5400);
      const huge = renderTranscript([
        user("x"),
        call("t4", "list_notes", {}),
        result("t4", "n".repeat(9000)),
        user("y"),
      ]);
      expect(huge).toContain("the full result was received");
      expect(huge).not.toContain("(cut off)");
    });

    it("notes a call that has no result yet", () => {
      const out = renderTranscript([user("x"), call("t3", "read_note", { path: "A" }), user("y")]);
      expect(out).toContain('[Not shown to the user: used the read_note tool with {"path":"A"}]');
    });
  });

  it("doesn't mistake other words for a sign-in or a limit", () => {
    // Pieces of longer words and stray numbers used to be taken for these.
    expect(claudeCodeError("could not generate the output").kind).toBe("server");
    expect(claudeCodeError("The design in the file is broken").kind).toBe("server");
    expect(claudeCodeError("exited after 401 ms").kind).toBe("server");
    expect(claudeCodeError("accurate to a fraction").kind).toBe("server");
    // The real ones still are.
    expect(claudeCodeError("Not logged in · Please run /login").kind).toBe("auth");
    expect(claudeCodeError("Invalid API key").kind).toBe("auth");
    expect(claudeCodeError("5-hour usage limit reached").kind).toBe("rate_limit");
    expect(claudeCodeError("rate limit exceeded").kind).toBe("rate_limit");
    expect(claudeCodeError("spawn claude ENOENT").kind).toBe("not_found");
    expect(claudeCodeError("Claude Code isn't installed, or couldn't be found.").kind).toBe(
      "not_found",
    );
  });
});
