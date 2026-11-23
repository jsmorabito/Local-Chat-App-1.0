import { collect } from "@local-chat/providers";
import { describe, expect, it } from "vitest";
import { claudeCodeRunner } from "./claudeCodeRunner";
import { createProvider } from "./providerFactory";
import type { HttpEvent, RustFetchDeps } from "./rustFetch";

/** A fake Rust side: records calls and lets the test push what Claude Code "prints". */
function fakeDeps(options: { failToStart?: string } = {}) {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  let emit: (e: HttpEvent) => void = () => {};
  const listeners = new Map<string, (payload: unknown) => void>();
  const stopped: string[] = [];
  const deps: RustFetchDeps = {
    listen: (event, handler) => {
      listeners.set(event, handler);
      return Promise.resolve(() => {
        listeners.delete(event);
        stopped.push(event);
      });
    },
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "claude_code_request") {
        emit = (args.onEvent as { send: (e: HttpEvent) => void }).send;
        if (options.failToStart) return Promise.reject(options.failToStart);
        return new Promise<void>(() => {});
      }
      return Promise.resolve();
    },
    channel: (onEvent) => ({ send: onEvent }),
  };
  return {
    deps,
    calls,
    emit: (e: HttpEvent) => emit(e),
    listeners,
    stopped,
    /** The backend asking for a result to be redacted. */
    redact: (payload: unknown) => listeners.get("claude-code-redact")?.(payload),
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const line = (o: unknown): HttpEvent => ({ type: "chunk", data: JSON.stringify(o) });

describe("claude code runner", () => {
  it("sends the conversation to Rust and yields each line it prints", async () => {
    const b = fakeDeps();
    const run = claudeCodeRunner(b.deps);
    const got: string[] = [];
    const reading = (async () => {
      for await (const l of run({ system: "S", prompt: "P", model: "sonnet" })) got.push(l);
    })();
    await tick();
    expect(b.calls[0]).toMatchObject({
      cmd: "claude_code_request",
      args: { system: "S", prompt: "P", model: "sonnet" },
    });
    b.emit({ type: "head", status: 200, headers: [] });
    b.emit({ type: "chunk", data: "one" });
    b.emit({ type: "chunk", data: "two" });
    b.emit({ type: "end" });
    await reading;
    expect(got).toEqual(["one", "two"]);
  });

  it("makes a working provider from a configured Claude Code entry", async () => {
    const b = fakeDeps();
    const provider = createProvider({ id: "p-1", label: "Claude", preset: "claude-code" }, b.deps);
    expect(provider.id).toBe("claude-code");
    expect(provider.capabilities("sonnet")).toEqual({
      streaming: true,
      toolCalls: false,
      images: false,
    });
    const pending = collect(
      provider.stream({
        model: "sonnet",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      }),
    );
    await tick();
    b.emit(
      line({
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hello" } },
      }),
    );
    b.emit(line({ type: "result", is_error: false, result: "Hello" }));
    b.emit({ type: "end" });
    expect((await pending).text).toBe("Hello");
  });

  it("explains a program that isn't signed in", async () => {
    const b = fakeDeps();
    const provider = createProvider({ id: "p-1", label: "C", preset: "claude-code" }, b.deps);
    const pending = collect(
      provider.stream({
        model: "",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      }),
    );
    pending.catch(() => {});
    await tick();
    b.emit({ type: "error", message: "Not logged in · Please run /login" });
    await expect(pending).rejects.toMatchObject({ kind: "auth" });
  });

  it("reports a program that can't be found", async () => {
    const b = fakeDeps({ failToStart: "Claude Code isn't installed, or couldn't be found." });
    const provider = createProvider({ id: "p-1", label: "C", preset: "claude-code" }, b.deps);
    await expect(
      collect(
        provider.stream({
          model: "",
          messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
        }),
      ),
    ).rejects.toMatchObject({ kind: "not_found" });
  });

  it("cancels the program when the reply is stopped", async () => {
    const b = fakeDeps();
    const ctl = new AbortController();
    const provider = createProvider({ id: "p-1", label: "C", preset: "claude-code" }, b.deps);
    const pending = collect(
      provider.stream({
        model: "",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
        signal: ctl.signal as never,
      }),
    );
    await tick();
    ctl.abort();
    expect((await pending).stopReason).toBe("cancelled");
    expect(b.calls.some((c) => c.cmd === "provider_cancel")).toBe(true);
  });

  it("sends no chat or mode, and listens for nothing, when Claude Code has no tools", async () => {
    const b = fakeDeps();
    const run = claudeCodeRunner(b.deps);
    const reading = (async () => {
      for await (const l of run({ system: "S", prompt: "P", model: "" })) void l;
    })();
    await tick();
    expect(b.calls[0]!.args).toMatchObject({ chatKey: null, mode: null });
    expect(b.listeners.size).toBe(0);
    b.emit({ type: "end" });
    await reading;
  });

  it("passes the chat and mode, and redacts each tool result before Claude Code sees it", async () => {
    const b = fakeDeps();
    const run = claudeCodeRunner(b.deps);
    const reading = (async () => {
      for await (const l of run({
        system: "S",
        prompt: "P",
        model: "sonnet",
        tools: {
          chatKey: "lib/chat.md",
          mode: "accept-edits",
          redact: (t) => t.replace("sk-secret", "[hidden]"),
        },
      }))
        void l;
    })();
    await tick();
    expect(b.calls.find((c) => c.cmd === "claude_code_request")!.args).toMatchObject({
      chatKey: "lib/chat.md",
      mode: "accept-edits",
    });
    const id = (b.calls[0]!.args as { requestId: string }).requestId;
    // A result for another reply is left alone; this reply's is redacted and sent back.
    b.redact({ requestId: "someone-else", id: "x", text: "sk-secret" });
    b.redact({ requestId: id, id: "r1", text: "the key is sk-secret" });
    expect(b.calls.filter((c) => c.cmd === "claude_code_redacted")).toEqual([
      { cmd: "claude_code_redacted", args: { id: "r1", text: "the key is [hidden]" } },
    ]);
    b.emit({ type: "end" });
    await reading;
    // Done: it stops listening, so a later reply's results aren't also redacted here.
    expect(b.stopped).toEqual(["claude-code-redact"]);
  });
});
