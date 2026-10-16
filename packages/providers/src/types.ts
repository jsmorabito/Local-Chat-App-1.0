// The provider-neutral interface every adapter implements (build plan task 1.3).
// No Node, DOM or Tauri types: this package also runs inside the Obsidian plugin, including on
// mobile (docs/decisions.md D8). Runtime objects such as AbortSignal and fetch are described by
// the small structural types below, so callers pass whatever their platform provides.

/** The subset of AbortSignal this package uses. */
export interface AbortSignalLike {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

export interface TextBlock {
  type: "text";
  text: string;
}

export interface ImageBlock {
  type: "image";
  /** MIME type, for example `image/png`. */
  mediaType: string;
  /** Base64-encoded image bytes. */
  data: string;
}

/** A tool call made by the model (in an assistant message). */
export interface ToolCallBlock {
  type: "tool_call";
  id: string;
  name: string;
  input: unknown;
}

/** The result of a tool call, sent back to the model (in a user message). */
export interface ToolResultBlock {
  type: "tool_result";
  callId: string;
  content: string;
  isError?: boolean;
}

export type ContentBlock = TextBlock | ImageBlock | ToolCallBlock | ToolResultBlock;

export interface ChatMessage {
  role: "user" | "assistant";
  content: ContentBlock[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema for the tool's input (an object schema). */
  inputSchema: Record<string, unknown>;
}

export interface ChatRequest {
  model: string;
  /** System prompt, sent the way each provider expects. */
  system?: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
  /** Aborting ends the stream with a `done` event whose `stopReason` is `cancelled`. */
  signal?: AbortSignalLike;
}

export type StopReason = "end" | "tool_calls" | "max_tokens" | "cancelled" | "other";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/**
 * Events from a streaming response, in order: any number of `text` and `tool_call` events, at
 * most one `usage`, then exactly one `done`. Errors are thrown from the iterator as
 * `ProviderError`; cancelling is not an error.
 */
export type StreamEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "usage"; usage: Usage }
  | { type: "done"; stopReason: StopReason };

export interface ModelInfo {
  id: string;
  /** Display name, when the provider has one. */
  name?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface Capabilities {
  streaming: boolean;
  /** The model can call tools. */
  toolCalls: boolean;
  /** The model accepts image input. */
  images: boolean;
}

export interface Provider {
  /** Stable provider id, for example `openai` or `openai-compatible` (chat-format.md §2.3). */
  readonly id: string;
  /** What the given model supports. Unknown models get conservative answers. */
  capabilities(model: string): Capabilities;
  listModels(options?: { signal?: AbortSignalLike }): Promise<ModelInfo[]>;
  /** Stream a response. Throws `ProviderError` with kind `unsupported` for requests the model can't take. */
  stream(request: ChatRequest): AsyncIterable<StreamEvent>;
}

/** A whole response, as returned by {@link collect}. */
export interface ChatResponse {
  text: string;
  toolCalls: ToolCallBlock[];
  stopReason: StopReason;
  usage?: Usage;
}
