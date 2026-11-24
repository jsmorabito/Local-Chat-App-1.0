// The ToolHost the tool loop uses in the app (task 5.2b): every call goes to Rust's permission
// gate, which checks hard limits, decides by mode, asks the user when needed, and runs the tool.
import type { ToolDefinition } from "@local-chat/providers";
import { cancel, ensureListening, settled } from "./approvals";
import { listTools, toolCall, type ToolInfo } from "./backend";
import { ensureReviewListening, registerReviewer, type ReviewHandler } from "./reviews";
import type { ToolHost, ToolOutcome } from "./tools";

function invocationId(): string {
  return `call-${crypto.randomUUID()}`;
}

export function toDefinition(t: ToolInfo): ToolDefinition {
  return { name: t.name, description: t.description, inputSchema: t.inputSchema };
}

/**
 * Tools for one chat in one permission mode (the mode is the chat's, decided in Rust). In Auto,
 * `review` judges the calls Rust's rules engine sends for review (task 7.2).
 */
export function gateHost(chatKey: string, mode: string, review?: ReviewHandler): ToolHost {
  let current = mode;
  let reviewer = review;
  return {
    restrict: () => {
      current = "manual";
      reviewer = undefined;
    },
    definitions: async () => (await listTools(chatKey)).map(toDefinition),
    execute: async (call, signal): Promise<ToolOutcome> => {
      const id = invocationId();
      await ensureListening();
      await ensureReviewListening();
      const onAbort = () => void cancel(id);
      if (signal?.aborted) return { status: "cancelled" };
      const unregister = reviewer ? registerReviewer(id, reviewer) : () => {};
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const outcome = await toolCall({
          invocationId: id,
          chatKey,
          mode: current,
          name: call.name,
          input: call.input,
        });
        return {
          status: outcome.status,
          ...(outcome.result !== undefined ? { result: outcome.result } : {}),
          ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
          ...(outcome.review ? { review: outcome.review } : {}),
          ...(outcome.fallback ? { fallback: true } : {}),
        };
      } finally {
        signal?.removeEventListener("abort", onAbort);
        unregister();
        settled(id);
      }
    },
  };
}
