// The tool side of a reply (task 5.1). A `ToolHost` offers tools to the model and runs the calls
// it makes. Behind it, every call goes through the permission gate (Rust, task 5.2); the loop in
// streamReply never runs anything itself.
import type { ToolPart } from "@local-chat/chat-format";
import type { ToolDefinition } from "@local-chat/providers";

export type ToolOutcomeStatus = "ok" | "error" | "denied" | "blocked" | "cancelled";

export interface ToolOutcome {
  status: ToolOutcomeStatus;
  /** The result text, for `ok` and `error`. */
  result?: string;
  /** Why it was denied or blocked (shown and sent to the model). */
  reason?: string;
  /** MCP server name, for MCP tools. */
  server?: string;
  /** Auto's reviewer's verdict (task 7.4). */
  review?: { decision: string; reason: string };
  /** This denial switched the chat from Auto to Manual. */
  fallback?: boolean;
}

export interface ToolCallRequest {
  id: string;
  name: string;
  input: unknown;
}

export interface ToolHost {
  definitions(): ToolDefinition[] | Promise<ToolDefinition[]>;
  /** The definitions change as the reply goes on (tools loaded on demand): ask again each step. */
  dynamic?: boolean;
  /** Check permission and run one call. Never throws for a refusal: it returns `denied`/`blocked`. */
  execute(call: ToolCallRequest, signal?: AbortSignal): Promise<ToolOutcome>;
  /** Run the rest of this reply as Manual (after a flagged result, task 7.3). */
  restrict?(): void;
}

/** Auto's verdict on one tool result (task 7.3): null when it wasn't flagged. */
export interface ScreenOutcome {
  /** Why it was flagged, for the user and the file. */
  flagged: string;
  /** The user let it through to the model. */
  allowed: boolean;
}

export type ResultScreen = (
  call: { name: string; result: string },
  signal?: AbortSignal,
) => Promise<ScreenOutcome | null>;

/**
 * Sent with the system prompt whenever the model has tools. The chat folds each run of tool calls
 * into one collapsed line, so the user never sees a tool's raw result: a model that writes "I
 * listed them above" after a search has shown them nothing.
 */
export const TOOL_RESULTS_NOTE =
  'The user doesn\'t see tool results, only your replies. When you use a tool to get something for the user (a list, a search, a file\'s contents), put what they asked for in your reply itself, summarized or in full; never refer to it as "above" or "in the results". When a result gives an issue or task a url, write its identifier as a link, like [TAS-4](url).';

/** The system prompt with `TOOL_RESULTS_NOTE` added at the end. */
export function withToolNote(system: string | undefined): string {
  return system ? `${system}\n\n${TOOL_RESULTS_NOTE}` : TOOL_RESULTS_NOTE;
}

/** Most model ↔ tool round trips in one reply; the reply stops with a notice after that. */
export const DEFAULT_MAX_TOOL_STEPS = 25;

/** What the model is told for a tool part read from a chat file or just finished. */
export function resultForModel(part: ToolPart): { content: string; isError: boolean } {
  const status = part.meta.status ?? "pending";
  // A flagged result the user chose not to pass on is never sent, now or when the chat goes on.
  if (part.meta.withheld === true)
    return {
      content:
        "This result was withheld. It looked like it might contain instructions for the assistant, and the user chose not to pass it on.",
      isError: true,
    };
  switch (status) {
    case "ok":
      return { content: part.result ?? "", isError: false };
    case "error":
      return { content: part.result ?? "The tool failed.", isError: true };
    case "denied":
      return {
        content: `The user or the permission settings didn't allow this call${part.meta.reason ? `: ${part.meta.reason}` : "."}`,
        isError: true,
      };
    case "blocked":
      return {
        content: `This call was blocked by a safety limit${part.meta.reason ? `: ${part.meta.reason}` : "."}`,
        isError: true,
      };
    default:
      return { content: "The call was cancelled before it finished.", isError: true };
  }
}
