// A scripted provider for tests of anything that talks to a model (tool loop, permissions,
// streaming UI). Each call to `stream` plays the next script in order.
import { ProviderError } from "./errors.js";
import { assertSupported, guardStream } from "./stream.js";
import type { Capabilities, ChatRequest, ModelInfo, Provider, StreamEvent } from "./types.js";

export type MockStep =
  | StreamEvent
  /** Pause until the promise settles (to test cancelling mid-stream). */
  | { type: "wait"; until: Promise<unknown> }
  /** Throw this error at this point in the stream. */
  | { type: "error"; error: ProviderError };

/** One response: a list of steps, or a function of the request that returns them. */
export type MockScript = MockStep[] | ((request: ChatRequest) => MockStep[]);

export interface MockProviderOptions {
  id?: string;
  scripts?: MockScript[];
  models?: ModelInfo[];
  capabilities?: Partial<Capabilities> | ((model: string) => Partial<Capabilities>);
}

const DEFAULT_CAPS: Capabilities = { streaming: true, toolCalls: true, images: true };

export class MockProvider implements Provider {
  readonly id: string;
  /** Every request received, deep-copied at the time of the call (without the signal). */
  readonly requests: Omit<ChatRequest, "signal">[] = [];
  private readonly scripts: MockScript[];
  private readonly models: ModelInfo[];
  private readonly caps: MockProviderOptions["capabilities"];

  constructor(options: MockProviderOptions = {}) {
    this.id = options.id ?? "mock";
    this.scripts = [...(options.scripts ?? [])];
    this.models = options.models ?? [{ id: "mock-model", name: "Mock model" }];
    this.caps = options.capabilities;
  }

  /** Add scripts for later calls. */
  enqueue(...scripts: MockScript[]): void {
    this.scripts.push(...scripts);
  }

  /** Scripts not yet played. */
  get remaining(): number {
    return this.scripts.length;
  }

  capabilities(model: string): Capabilities {
    const overrides = typeof this.caps === "function" ? this.caps(model) : this.caps;
    return { ...DEFAULT_CAPS, ...overrides };
  }

  async listModels(): Promise<ModelInfo[]> {
    return this.models.map((m) => ({ ...m }));
  }

  stream(request: ChatRequest): AsyncIterable<StreamEvent> {
    assertSupported(this.id, request, this.capabilities(request.model));
    const { signal, ...rest } = request;
    this.requests.push(JSON.parse(JSON.stringify(rest)) as Omit<ChatRequest, "signal">);
    const script = this.scripts.shift();
    if (!script) {
      throw new ProviderError("unknown", "MockProvider has no script left for this request", {
        provider: this.id,
      });
    }
    const steps = typeof script === "function" ? script(request) : script;
    return guardStream(play(steps), signal);
  }
}

async function* play(steps: MockStep[]): AsyncGenerator<StreamEvent> {
  for (const step of steps) {
    // Yield to the event loop between events, like a real network stream.
    await Promise.resolve();
    if (step.type === "wait") await step.until;
    else if (step.type === "error") throw step.error;
    else yield step;
  }
}

/** Steps for a plain text reply, split into chunks of the given words. */
export function textReply(
  text: string,
  options: { chunkWords?: number; usage?: { inputTokens: number; outputTokens: number } } = {},
): MockStep[] {
  const words = text.split(/(?<= )/);
  const size = options.chunkWords ?? 1;
  const steps: MockStep[] = [];
  for (let i = 0; i < words.length; i += size)
    steps.push({ type: "text", text: words.slice(i, i + size).join("") });
  if (options.usage) steps.push({ type: "usage", usage: options.usage });
  steps.push({ type: "done", stopReason: "end" });
  return steps;
}

/** Steps for a reply that calls one or more tools. */
export function toolCallReply(
  calls: { id: string; name: string; input: unknown }[],
  text = "",
): MockStep[] {
  return [
    ...(text ? [{ type: "text" as const, text }] : []),
    ...calls.map((c) => ({ type: "tool_call" as const, ...c })),
    { type: "done", stopReason: "tool_calls" },
  ];
}
