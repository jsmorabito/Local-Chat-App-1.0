// Helpers shared by all adapters: collecting a stream, cancellation, and request checks.
import { ProviderError } from "./errors.js";
import type {
  AbortSignalLike,
  Capabilities,
  ChatRequest,
  ChatResponse,
  StreamEvent,
  ToolCallBlock,
} from "./types.js";

/** Read a whole stream into one response. Text events are joined; tool calls kept in order. */
export async function collect(stream: AsyncIterable<StreamEvent>): Promise<ChatResponse> {
  const response: ChatResponse = { text: "", toolCalls: [], stopReason: "other" };
  for await (const event of stream) {
    if (event.type === "text") response.text += event.text;
    else if (event.type === "tool_call")
      response.toolCalls.push({
        type: "tool_call",
        id: event.id,
        name: event.name,
        input: event.input,
      });
    else if (event.type === "usage") response.usage = event.usage;
    else response.stopReason = event.stopReason;
  }
  return response;
}

/**
 * Wrap an adapter's raw event stream so every stream behaves the same way:
 * - aborting ends it with `done: cancelled` (keeping text already received), not an error;
 * - it always ends with exactly one `done` event;
 * - nothing is emitted after `done`.
 */
export async function* guardStream(
  source: AsyncIterable<StreamEvent>,
  signal?: AbortSignalLike,
): AsyncGenerator<StreamEvent> {
  if (signal?.aborted) {
    yield { type: "done", stopReason: "cancelled" };
    return;
  }
  const iterator = source[Symbol.asyncIterator]();
  let aborted = false;
  let wake: (() => void) | undefined;
  const onAbort = () => {
    aborted = true;
    wake?.();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  const abortPromise = new Promise<"aborted">((resolve) => {
    wake = () => resolve("aborted");
    if (aborted) resolve("aborted");
  });
  try {
    while (true) {
      const next = await Promise.race([iterator.next(), abortPromise]);
      if (next === "aborted" || aborted) {
        void iterator.return?.();
        yield { type: "done", stopReason: "cancelled" };
        return;
      }
      if (next.done) {
        yield { type: "done", stopReason: "end" };
        return;
      }
      yield next.value;
      if (next.value.type === "done") {
        void iterator.return?.();
        return;
      }
    }
  } catch (e) {
    if (aborted) {
      yield { type: "done", stopReason: "cancelled" };
      return;
    }
    throw e;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

/** Throw `unsupported` if the request uses tools or images the model can't take. */
export function assertSupported(provider: string, request: ChatRequest, caps: Capabilities): void {
  if (request.tools?.length && !caps.toolCalls) {
    throw new ProviderError(
      "unsupported",
      `${request.model} on ${provider} doesn't support tool calls`,
      { provider },
    );
  }
  const hasImage = request.messages.some((m) => m.content.some((b) => b.type === "image"));
  if (hasImage && !caps.images) {
    throw new ProviderError(
      "unsupported",
      `${request.model} on ${provider} doesn't accept images`,
      { provider },
    );
  }
}

/** All tool calls in an assistant message, for building follow-up requests. */
export function toolCallsOf(content: ChatRequest["messages"][number]["content"]): ToolCallBlock[] {
  return content.filter((b): b is ToolCallBlock => b.type === "tool_call");
}
