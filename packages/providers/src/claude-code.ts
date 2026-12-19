// A provider that runs the user's own Claude Code (`claude -p`), signed in with their Claude plan.
// The app never sees the login: it only starts the user's installed program and reads what it
// prints. Claude Code is started with every tool, hook and MCP server turned off, so this is a
// plain text chat; the app's own tools are not offered to it (yet).
//
// Starting a program isn't something a Node-free package can do, so it is injected as `run`,
// which yields the program's output one line at a time (each line a JSON message).
import { ProviderError } from "./errors.js";
import { guardStream } from "./stream.js";
import type {
  AbortSignalLike,
  Capabilities,
  ChatMessage,
  ChatRequest,
  ModelInfo,
  Provider,
  StreamEvent,
  ToolResultBlock,
  Usage,
} from "./types.js";

export const CLAUDE_CODE_PROVIDER_ID = "claude-code";

/** What the app asks the runner to start. */
/** Who a reply's tool calls belong to, so they go through that chat's permission gate. */
export interface ClaudeCodeToolContext {
  chatKey: string;
  /** The chat's permission mode. */
  mode: string;
  /** Hides secrets in a tool result before Claude Code sees it. */
  redact?: (text: string) => string;
}

export interface ClaudeCodeRun {
  system: string;
  /** Sent on the program's standard input. */
  prompt: string;
  /** A model alias or id Claude Code accepts; empty means its own default. */
  model: string;
  /** Present when Claude Code may use the app's tools. */
  tools?: ClaudeCodeToolContext;
  signal?: AbortSignalLike;
}

/** Starts Claude Code and yields each line it prints. Rejects with the program's own error. */
export type ClaudeCodeRunner = (run: ClaudeCodeRun) => AsyncIterable<string>;

export interface ClaudeCodeOptions {
  run: ClaudeCodeRunner;
  /**
   * The chat a reply belongs to. Without it (or when the request offers no tools) Claude Code
   * answers in text only.
   */
  toolContext?: () => ClaudeCodeToolContext | null;
}

/** Claude Code's name for a tool from this app's server; the app shows the plain name. */
const TOOL_PREFIX = "mcp__localchat__";

/** The tool that runs another by name when connector tools are held back (`tool_loading.rs`). */
const USE_TOOL = "use_tool";

function unwrapUseTool(input: unknown): { name: string; input: unknown } | null {
  if (!input || typeof input !== "object") return null;
  const { name, input: inner } = input as { name?: unknown; input?: unknown };
  return typeof name === "string" && name ? { name, input: inner ?? {} } : null;
}

/** How the app's side words a denial or block (`claude_tools.rs`), read back for the call's status. */
const DENIED = "Denied by the user";
const BLOCKED = "Blocked by Interfacer's safety rules";
const CANCELLED = "Cancelled.";

/** The status and reason a tool result stands for. */
export function toolOutcome(
  text: string,
  isError: boolean,
): { status: "ok" | "error" | "denied" | "blocked" | "cancelled"; reason?: string } {
  if (!isError) return { status: "ok" };
  const reasonAfter = (prefix: string) => {
    const rest = text
      .slice(prefix.length)
      .replace(/^[:.]\s*/, "")
      .trim();
    return rest ? { reason: rest } : {};
  };
  if (text.startsWith(DENIED)) return { status: "denied", ...reasonAfter(DENIED) };
  if (text.startsWith(BLOCKED)) return { status: "blocked", ...reasonAfter(BLOCKED) };
  if (text === CANCELLED) return { status: "cancelled" };
  return { status: "error" };
}

/** Aliases Claude Code accepts; each means the newest model of that kind. */
export const CLAUDE_CODE_MODELS: ModelInfo[] = [
  { id: "sonnet", name: "Sonnet 5.5" },
  { id: "opus", name: "Opus 5.5" },
  { id: "haiku", name: "Haiku 5.5" },
];

function textOf(message: ChatMessage): string {
  return message.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .filter(Boolean)
    .join("\n");
}

/** Most characters of one tool call's input, and of one result, written into the prompt. */
const INPUT_LIMIT = 400;
const RESULT_LIMIT = 6000;

const clip = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit)}…(cut off)` : text;

/**
 * A result shortened for the transcript. It says the tool's answer was whole when it arrived:
 * a bare "(cut off)" made the model think the tool had failed and call it again.
 */
const clipResult = (text: string) =>
  text.length > RESULT_LIMIT
    ? `${text.slice(0, RESULT_LIMIT)}…(shortened here; the full result was received)`
    : text;

/**
 * What a turn says, including the tools it used: Claude Code starts each reply fresh from this
 * text, so a tool's result (the id of the task it just made, a denied change) has to be in it or
 * the next message can't refer back to it.
 */
function turnText(message: ChatMessage, results: Map<string, ToolResultBlock>): string {
  const parts: string[] = [];
  const text = textOf(message).trim();
  if (text) parts.push(text);
  for (const block of message.content) {
    if (block.type !== "tool_call") continue;
    const input = JSON.stringify(block.input ?? {});
    const result = results.get(block.id);
    const outcome = result
      ? ` -> ${result.isError ? "failed: " : ""}${clipResult(result.content)}`
      : "";
    // Marked as hidden: written inside the assistant's turn, a result read to the model as
    // something the user had already seen ("I listed them above").
    parts.push(
      `[Not shown to the user: used the ${block.name} tool with ${clip(input, INPUT_LIMIT)}${outcome}]`,
    );
  }
  return parts.join("\n");
}

/** Ends a transcript: earlier tool results were never on the user's screen. */
export const HIDDEN_NOTE =
  'The user never saw anything marked "Not shown to the user", even where a reply above says otherwise: if they ask for it, write it out in your reply.';

/**
 * The conversation as one prompt. A single message is sent as it is; a longer conversation is
 * written out as a transcript, because `claude -p` takes one prompt, not a message list.
 */
export function renderTranscript(messages: ChatMessage[]): string {
  const results = new Map<string, ToolResultBlock>();
  for (const m of messages) {
    for (const b of m.content) if (b.type === "tool_result") results.set(b.callId, b);
  }
  const turns: { role: "user" | "assistant"; text: string }[] = [];
  for (const m of messages) {
    // A message that only carries tool results is folded into the call it answers.
    const text = turnText(m, results);
    if (text === "") continue;
    const last = turns.at(-1);
    // A reply interrupted by tool calls is several assistant messages; they read as one turn.
    if (last && last.role === m.role) last.text += `\n${text}`;
    else turns.push({ role: m.role, text });
  }
  if (turns.length === 0) return "";
  if (turns.length === 1 && turns[0]!.role === "user") return turns[0]!.text;
  const lines = turns.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.text}`);
  return `This is the conversation so far.\n\n${lines.join("\n\n")}\n\nReply to the user's last message. Don't repeat the labels. ${HIDDEN_NOTE}`;
}

interface Line {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  /** Set on the reply Claude Code makes up to show an API error. */
  isApiErrorMessage?: boolean;
  result?: string;
  error?: string;
  model?: string;
  message?: {
    content?: {
      type?: string;
      text?: string;
      id?: string;
      name?: string;
      input?: unknown;
      tool_use_id?: string;
      is_error?: boolean;
      content?: string | { type?: string; text?: string }[];
    }[];
  };
  event?: {
    type?: string;
    delta?: { type?: string; text?: string };
    content_block?: { type?: string; id?: string; name?: string };
  };
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
}

function usageOf(u: NonNullable<Line["usage"]>): Usage {
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: (u.input_tokens ?? 0) + read + write,
    outputTokens: u.output_tokens ?? 0,
    ...(read ? { cacheReadTokens: read } : {}),
    ...(write ? { cacheWriteTokens: write } : {}),
  };
}

/** What a signed-out Claude Code reply says; the chat looks for it to offer a Sign in button. */
export const CLAUDE_SIGN_IN_MESSAGE = "Claude Code needs you to sign in.";

/** Whether Claude Code's error text means its sign-in is missing, expired or revoked. */
export function isSignInProblem(text: string): boolean {
  return /not logged in|please (log|sign) in|run \/login|invalid (api key|credentials|token)|authentication (failed|error|required)|failed to authenticate|oauth (access )?token (has been )?(revoked|expired)|\bunauthorized\b|\bHTTP 401\b|\bAPI Error: 401\b/i.test(
    text,
  );
}

/** Turn Claude Code's own error text into the app's error kinds. */
export function claudeCodeError(
  message: string,
  provider = CLAUDE_CODE_PROVIDER_ID,
): ProviderError {
  const text = message.trim() || "Claude Code failed without saying why.";
  // Whole phrases Claude Code uses, not loose words: "design in", "generate" and a stray "401"
  // inside a longer message are not auth or limit problems.
  if (isSignInProblem(text)) {
    return new ProviderError("auth", `${CLAUDE_SIGN_IN_MESSAGE} (${text})`, { provider });
  }
  if (
    /usage limit|rate limit|limit reached|hit your limit|quota|too many requests|\bHTTP 429\b/i.test(
      text,
    )
  ) {
    return new ProviderError("rate_limit", `Your Claude plan's limit was reached. (${text})`, {
      provider,
    });
  }
  if (
    /\benoent\b|command not found|no such file or directory|isn't installed|couldn't be found/i.test(
      text,
    )
  ) {
    return new ProviderError(
      "not_found",
      `Claude Code isn't installed or couldn't be found. Install it from claude.com/claude-code. (${text})`,
      { provider },
    );
  }
  return new ProviderError("server", text, { provider });
}

export class ClaudeCodeProvider implements Provider {
  readonly id = CLAUDE_CODE_PROVIDER_ID;

  constructor(private readonly options: ClaudeCodeOptions) {}

  /** Its tools are the app's, through the permission gate, when the chat gives a context. */
  capabilities(): Capabilities {
    return { streaming: true, toolCalls: !!this.options.toolContext, images: false };
  }

  async listModels(): Promise<ModelInfo[]> {
    return CLAUDE_CODE_MODELS;
  }

  stream(request: ChatRequest): AsyncIterable<StreamEvent> {
    return guardStream(this.events(request), request.signal);
  }

  private async *events(request: ChatRequest): AsyncGenerator<StreamEvent> {
    const prompt = renderTranscript(request.messages);
    if (!prompt) {
      throw new ProviderError("invalid_request", "There is nothing to send.", {
        provider: this.id,
      });
    }
    // Tools are offered only when the chat asked for them and says whose they are.
    const tools = request.tools?.length ? (this.options.toolContext?.() ?? null) : null;
    const lines = this.options.run({
      system: request.system?.trim() || "You are a helpful assistant.",
      prompt,
      model: request.model,
      ...(tools ? { tools } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
    });
    let sawDelta = false;
    let sawModel = false;
    let held = "";
    for await (const raw of lines) {
      const text = raw.trim();
      if (!text.startsWith("{")) continue;
      let line: Line;
      try {
        line = JSON.parse(text) as Line;
      } catch {
        continue; // Not a message we understand; Claude Code also prints progress notes.
      }
      if (line.type === "system" && line.subtype === "init" && line.model && !sawModel) {
        sawModel = true;
        yield { type: "model", model: line.model };
      } else if (
        line.type === "stream_event" &&
        line.event?.type === "content_block_delta" &&
        line.event.delta?.type === "text_delta" &&
        line.event.delta.text
      ) {
        sawDelta = true;
        yield { type: "text", text: line.event.delta.text };
      } else if (
        line.type === "stream_event" &&
        line.event?.type === "content_block_start" &&
        line.event.content_block?.type === "tool_use" &&
        line.event.content_block.id &&
        line.event.content_block.name
      ) {
        // The model has begun writing a call. Its input can take minutes to arrive (a whole
        // file, say), and the full message comes only after, so show the call now, with the
        // input filled in later. `use_tool` waits: the tool it runs isn't known yet.
        const b = line.event.content_block;
        const name = b.name!.startsWith(TOOL_PREFIX) ? b.name!.slice(TOOL_PREFIX.length) : b.name!;
        if (name !== USE_TOOL) yield { type: "tool_started", id: b.id!, name, input: {} };
      } else if (line.type === "assistant") {
        const blocks = line.message?.content ?? [];
        if (!sawDelta) {
          // Partial messages weren't sent: take the whole message.
          const whole = blocks.map((b) => (b.type === "text" ? (b.text ?? "") : "")).join("");
          // Claude Code makes up a reply that repeats an API error the result then reports. That
          // text is held back: shown once, as the error, and only if no error follows.
          if (whole && line.isApiErrorMessage) held = whole;
          else if (whole && isSignInProblem(whole)) held += whole;
          else if (whole) yield { type: "text", text: whole };
        }
        for (const b of blocks) {
          if (b.type === "tool_use" && b.id && b.name) {
            const name = b.name.startsWith(TOOL_PREFIX) ? b.name.slice(TOOL_PREFIX.length) : b.name;
            // `use_tool` runs a connector tool that was held back from the list: show the tool
            // that really ran, with its own input.
            const inner = name === USE_TOOL ? unwrapUseTool(b.input) : null;
            yield {
              type: "tool_started",
              id: b.id,
              name: inner?.name ?? name,
              input: inner ? inner.input : (b.input ?? {}),
            };
          }
        }
      } else if (line.type === "user") {
        for (const b of line.message?.content ?? []) {
          if (b.type !== "tool_result" || !b.tool_use_id) continue;
          const text =
            typeof b.content === "string"
              ? b.content
              : (b.content ?? []).map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("");
          const { status, reason } = toolOutcome(text, b.is_error === true);
          yield {
            type: "tool_finished",
            id: b.tool_use_id,
            status,
            ...(status === "ok" || status === "error" ? { result: text } : {}),
            ...(reason ? { reason } : {}),
          };
        }
      } else if (line.type === "result") {
        if (line.is_error) throw claudeCodeError(line.result ?? line.error ?? "");
        if (held) yield { type: "text", text: held };
        if (line.usage) yield { type: "usage", usage: usageOf(line.usage) };
        yield { type: "done", stopReason: "end" };
        return;
      }
    }
    // The program ended without ever sending a result.
    throw new ProviderError("bad_response", "Claude Code ended without a reply.", {
      provider: this.id,
    });
  }
}
