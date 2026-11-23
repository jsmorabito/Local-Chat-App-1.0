// Starts the user's own Claude Code through Rust (`claude_code_request`) and yields what it
// prints, one line at a time, for the Claude Code provider (packages/providers/src/claude-code.ts).
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { claudeCodeError, type ClaudeCodeRunner } from "@local-chat/providers";
import type { HttpEvent, RustFetchDeps } from "./rustFetch";

const defaultDeps: RustFetchDeps = {
  invoke: (cmd, args) => invoke(cmd, args),
  channel: (onEvent) => new Channel<HttpEvent>(onEvent),
  listen: (event, handler) => listen(event, (e) => handler(e.payload)),
};

/** The backend asking for a tool result to be redacted before Claude Code sees it. */
interface RedactRequest {
  requestId: string;
  id: string;
  text: string;
}

let nextRequest = 0;

export function claudeCodeRunner(deps: RustFetchDeps = defaultDeps): ClaudeCodeRunner {
  return async function* run({ system, prompt, model, tools, signal }) {
    const requestId = `cc-${Date.now().toString(36)}-${(nextRequest++).toString(36)}`;
    const queue: ({ line: string } | { done: true } | { error: Error })[] = [];
    let wake: (() => void) | null = null;
    const push = (item: (typeof queue)[number]) => {
      queue.push(item);
      wake?.();
      wake = null;
    };

    const onEvent = (e: HttpEvent) => {
      switch (e.type) {
        case "chunk":
          push({ line: e.data });
          break;
        case "end":
        case "cancelled":
          push({ done: true });
          break;
        case "error":
          push({ error: claudeCodeError(e.message) });
          break;
        case "head":
          break;
      }
    };

    const onAbort = () =>
      void Promise.resolve(deps.invoke("provider_cancel", { requestId })).catch(() => {});
    signal?.addEventListener("abort", onAbort, { once: true });

    // With tools, every result is redacted here before Claude Code gets it (the backend waits
    // for this answer and withholds the result if none comes).
    let stopRedacting: (() => void) | undefined;
    if (tools && deps.listen) {
      stopRedacting = await deps.listen("claude-code-redact", (payload) => {
        const request = payload as RedactRequest;
        if (request.requestId !== requestId) return;
        const text = tools.redact ? tools.redact(request.text) : request.text;
        void deps.invoke("claude_code_redacted", { id: request.id, text });
      });
    }
    // A failure to even start (not installed, no provider) rejects the call itself.
    deps
      .invoke("claude_code_request", {
        requestId,
        system,
        prompt,
        model,
        chatKey: tools?.chatKey ?? null,
        mode: tools?.mode ?? null,
        onEvent: deps.channel(onEvent),
      })
      .catch((err: unknown) => push({ error: claudeCodeError(String(err)) }));

    try {
      while (true) {
        const item = queue.shift();
        if (item === undefined) {
          await new Promise<void>((r) => (wake = r));
          continue;
        }
        if ("line" in item) yield item.line;
        else if ("done" in item) return;
        else throw item.error;
      }
    } finally {
      signal?.removeEventListener("abort", onAbort);
      stopRedacting?.();
    }
  };
}
