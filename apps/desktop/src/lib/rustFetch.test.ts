import { collect } from "@local-chat/providers";
import { describe, expect, it } from "vitest";
import { createProvider } from "./providerFactory";
import { rustBaseUrl, rustFetch, type HttpEvent, type RustFetchDeps } from "./rustFetch";

/** Fake backend: records invokes and hands the test the channel callback. */
function fakeDeps() {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  let emit: ((e: HttpEvent) => void) | null = null;
  let finish: () => void = () => {};
  const deps: RustFetchDeps = {
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "provider_request") {
        emit = (args.onEvent as { send: (e: HttpEvent) => void }).send;
        return new Promise<void>((r) => (finish = r));
      }
      return Promise.resolve();
    },
    channel: (onEvent) => ({ send: onEvent }),
  };
  return {
    deps,
    calls,
    emit: (e: HttpEvent) => emit!(e),
    finish: () => finish(),
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("rust fetch", () => {
  it("sends the path, method, headers and body to provider_request and streams the body", async () => {
    const b = fakeDeps();
    const f = rustFetch("p1", b.deps);
    const pending = f(`${rustBaseUrl("p1")}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    await tick();
    const req = b.calls.find((c) => c.cmd === "provider_request")!;
    expect(req.args).toMatchObject({
      providerId: "p1",
      path: "chat/completions",
      method: "POST",
      headers: [["Content-Type", "application/json"]],
      body: "{}",
    });
    b.emit({ type: "head", status: 200, headers: [["Content-Type", "text/event-stream"]] });
    const res = await pending;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    b.emit({ type: "chunk", data: "Hel" });
    b.emit({ type: "chunk", data: "lo" });
    b.emit({ type: "end" });
    b.finish();
    expect(await res.text()).toBe("Hello");
  });

  it("refuses URLs for another provider", async () => {
    const f = rustFetch("p1", fakeDeps().deps);
    await expect(f("https://evil.example/x", { method: "GET", headers: {} })).rejects.toThrow(
      /Not a request for provider p1/,
    );
  });

  it("rejects like fetch when the connection fails before a response", async () => {
    const b = fakeDeps();
    const pending = rustFetch("p1", b.deps)(`${rustBaseUrl("p1")}/models`, {
      method: "GET",
      headers: {},
    });
    await tick();
    b.emit({ type: "error", message: "connection refused" });
    await expect(pending).rejects.toBeInstanceOf(TypeError);
  });

  it("surfaces an error in the middle of the body", async () => {
    const b = fakeDeps();
    const pending = rustFetch("p1", b.deps)(`${rustBaseUrl("p1")}/models`, {
      method: "GET",
      headers: {},
    });
    await tick();
    b.emit({ type: "head", status: 200, headers: [] });
    const res = await pending;
    b.emit({ type: "chunk", data: "par" });
    b.emit({ type: "error", message: "reset" });
    await expect(res.text()).rejects.toThrow("reset");
  });

  it("cancels the Rust request when the signal aborts", async () => {
    const b = fakeDeps();
    const controller = new AbortController();
    const pending = rustFetch("p1", b.deps)(`${rustBaseUrl("p1")}/models`, {
      method: "GET",
      headers: {},
      signal: controller.signal,
    });
    await tick();
    const id = b.calls[0]!.args.requestId;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(b.calls).toContainEqual({ cmd: "provider_cancel", args: { requestId: id } });
  });

  it("drives an OpenAI-compatible adapter without a key on the webview side", async () => {
    const b = fakeDeps();
    const provider = createProvider(
      { id: "p1", label: "OpenAI", preset: "openai", defaultModel: "gpt-4.1" },
      b.deps,
    );
    const done = collect(
      provider.stream({
        model: "gpt-4.1",
        messages: [{ role: "user", content: [{ type: "text", text: "Hi" }] }],
      }),
    );
    await tick();
    const req = b.calls.find((c) => c.cmd === "provider_request")!;
    expect(req.args.path).toBe("chat/completions");
    const headers = Object.fromEntries(req.args.headers as [string, string][]);
    expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain("authorization");
    b.emit({ type: "head", status: 200, headers: [["content-type", "text/event-stream"]] });
    b.emit({ type: "chunk", data: 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n' });
    b.emit({
      type: "chunk",
      data: 'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    });
    b.emit({ type: "end" });
    b.finish();
    const result = await done;
    expect(result.content).toEqual([{ type: "text", text: "Hello" }]);
  });

  it("refuses presets that aren't wired up yet", () => {
    expect(() => createProvider({ id: "a", label: "Claude", preset: "anthropic" })).toThrow(
      /aren't available yet/,
    );
  });
});
