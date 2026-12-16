// Subagents (docs/decisions.md, "Subagents"). The `delegate` tool hands a task to a helper that
// works in a clean conversation and gives back only its final answer, so what it read and the steps
// it took stay out of this chat's context. Like `load_tools`, it is handled here in the webview by
// wrapping the chat's tool host; the helper itself is run by `helperRunner.ts`.
import type { ToolDefinition } from "@local-chat/providers";
import type { ToolCallRequest, ToolHost, ToolOutcome } from "./tools";

export const DELEGATE = "delegate";
/** The tag on a helper's chat file. */
export const SUBAGENT_TAG = "subagent";
/** The longest a helper's answer can be; a longer one is cut with a note. */
export const HELPER_RESULT_LIMIT = 8000;
/** Most model and tool steps a helper takes. */
export const HELPER_MAX_STEPS = 10;
/** A helper is stopped after this long. */
export const HELPER_TIMEOUT_MS = 5 * 60 * 1000;

export interface HelperResult {
  ok: boolean;
  /** The helper's final answer, or why it failed. */
  text: string;
  /** The helper's chat, as `<library id>/<path>`, if one was made. */
  chat: string | null;
}

export type HelperRunner = (task: string, signal?: AbortSignal) => Promise<HelperResult>;

/**
 * The permission mode a helper's tool calls use. Nobody watches a helper's chat, so it never asks
 * (the unattended modes of scheduled tasks), and it never has more than the chat that started it:
 * Manual, Plan and Auto give it Plan (read only); Accept edits and Bypass give it Accept edits.
 * Auto is read only because a helper has neither Auto's rules engine and reviewer nor its screen
 * for instructions hidden in what it reads.
 */
export function helperMode(parentMode: string): "unattended:plan" | "unattended:accept-edits" {
  const mode = parentMode.replace(/^unattended:/, "");
  return mode === "accept-edits" || mode === "bypass"
    ? "unattended:accept-edits"
    : "unattended:plan";
}

/** The tool as the model sees it; with a helper model set, it is told the helper may be weaker. */
export function delegateDefinitionFor(helperModel: boolean): ToolDefinition {
  return {
    ...delegateDefinition,
    description: helperModel
      ? `${delegateDefinition.description} The helper runs on a separate, usually smaller model that may have fewer tools, so keep the task simple and say exactly what to report.`
      : delegateDefinition.description,
  };
}

export const delegateDefinition: ToolDefinition = {
  name: DELEGATE,
  description:
    "Hand a self-contained task to a helper that works on its own and gives back only its final answer. " +
    "Use it for work that needs a lot of reading or searching (going through many notes or chats, comparing sources) so " +
    "that material doesn't fill this conversation. The helper doesn't see this conversation: put everything it needs in the " +
    "task and say what the answer should contain. It can use your tools but can't ask the user anything (web search and the browser work for it only if you have " +
    "already used them in this chat), and it does one task at a time. Don't use it for a quick lookup you can do yourself.",
  inputSchema: {
    type: "object",
    properties: {
      task: {
        type: "string",
        description: "What to do and what to report back, with every detail the helper needs",
      },
    },
    required: ["task"],
  },
};

function cut(text: string): string {
  return text.length > HELPER_RESULT_LIMIT
    ? `${text.slice(0, HELPER_RESULT_LIMIT)}\n\n[The helper's answer was cut to its first ${HELPER_RESULT_LIMIT.toLocaleString()} characters.]`
    : text;
}

/** Adds `delegate` to a tool host. One helper runs at a time per host. */
export function subagentTools(
  host: ToolHost,
  run: HelperRunner,
  options: { helperModel?: boolean } = {},
): ToolHost {
  let busy = false;
  const definition = delegateDefinitionFor(options.helperModel === true);
  return {
    ...(host.dynamic ? { dynamic: true } : {}),
    definitions: async () => {
      const base = await host.definitions();
      // A helper with no tools could do nothing, so without tools there is nothing to delegate.
      return base.length > 0 ? [...base, definition] : base;
    },
    execute: async (call: ToolCallRequest, signal?: AbortSignal): Promise<ToolOutcome> => {
      if (call.name !== DELEGATE) return host.execute(call, signal);
      const input = call.input as { task?: unknown } | null;
      const task = typeof input?.task === "string" ? input.task.trim() : "";
      if (!task) return { status: "error", result: 'Say what the helper should do in "task".' };
      if (signal?.aborted) return { status: "cancelled" };
      if (busy)
        return {
          status: "error",
          result:
            "A helper is already working. Wait for its answer before handing off another task.",
        };
      busy = true;
      try {
        const result = await run(task, signal);
        const where = result.chat ? `\n\n(The helper's chat: ${result.chat})` : "";
        return {
          status: result.ok ? "ok" : "error",
          result: `${cut(result.text)}${where}`,
        };
      } catch (e) {
        return {
          status: "error",
          result: `The helper couldn't run: ${e instanceof Error ? e.message : String(e)}`,
        };
      } finally {
        busy = false;
      }
    },
    ...(host.restrict ? { restrict: () => host.restrict?.() } : {}),
  };
}
