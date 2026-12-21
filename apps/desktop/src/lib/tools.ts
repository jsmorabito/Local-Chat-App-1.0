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
  /** Only the reviewer model failed to answer; nothing suspicious was found. */
  unchecked?: boolean;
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

/**
 * How to work when there are tools. Without it a chat has no standing guidance at all unless the
 * user wrote some, and models stop at a plan, guess instead of looking, or say "done" unchecked.
 * It names no tool, so it holds whichever tools are on offer.
 */
export const WORK_GUIDANCE = [
  "How to work with your tools:",
  "- Do the task; don't describe it. When a tool can get the answer or make the change, use it instead of guessing or asking the user to do it. Never end a turn with a promise of later action (\"I'll check that now\"): make the call in the same turn.",
  "- Ask only when you can't go on: a fact you can't look up, or a choice that is the user's and costly to undo. Decide small things yourself and say what you chose.",
  "- Look before you change. Read a note or file before you edit it, and copy the exact text you replace.",
  "- Anything that comes from outside you (a date, a file's contents, search results, what a command printed) must come from a tool result, not from memory. If a tool failed or found nothing, say so plainly; never make up a result.",
  "- When a call fails, read the error and fix the cause. Try again once or twice, then tell the user what you tried and what is left.",
  "- Check your work. After a change, read it back or run the check before you say it is done, and say what you checked.",
  "- For a task with several steps, or a request with several parts, write the steps down first with the to-do tool (if you have one) and update it as you go. Keep going until every item is done.",
  "- Keep going until the request is done, then reply with the result. Don't narrate each step.",
].join("\n");

/**
 * Extra steering for models that tend to stop early or answer from memory instead of calling a
 * tool. The Claude models don't need it, so they don't get it.
 */
export const WEAKER_TOOL_USE_GUIDANCE =
  "You must use your tools for anything that needs current or outside information, arithmetic, or the state of the user's files and apps; don't answer those from memory. If you say you will do something, do it with a tool call in that same reply. Don't stop after a plan. When a request has several steps or parts, make your first call the todo tool to list them, then work through the list until every item is done. Use only the tools you were given, spelled exactly as listed; a tool name you were not given does not exist. If a call fails with \"no tool named\", pick the right name from your list instead of guessing again.";

const NEEDS_STEERING = /gpt|codex|gemini|gemma|grok|glm|qwen|deepseek|kimi|mistral|llama|minimax/i;

/** The model's own steering, or "" for models that don't need it (or when the model is unknown). */
export function modelSteering(model: string | undefined): string {
  return model && NEEDS_STEERING.test(model) ? WEAKER_TOOL_USE_GUIDANCE : "";
}

/**
 * The system prompt with the tool guidance added at the end: how to work, the model's own
 * steering if it needs any, then `TOOL_RESULTS_NOTE`.
 */
export function withToolNote(system: string | undefined, model?: string): string {
  return [system, WORK_GUIDANCE, modelSteering(model), TOOL_RESULTS_NOTE]
    .filter((s): s is string => !!s && s.trim() !== "")
    .join("\n\n");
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
      return {
        content: `The call was cancelled before it finished${part.meta.reason ? `: ${part.meta.reason}` : "."}`,
        isError: true,
      };
  }
}
