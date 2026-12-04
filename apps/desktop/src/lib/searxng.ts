// Web search's setup problems, as the chat recognises them.
import type { ToolPart } from "@local-chat/chat-format";

/** Starts every web_search error that means "needs setting up" (the same text as `SETUP_PREFIX`
 *  in `web_search.rs`). */
export const SETUP_PREFIX = "Web search isn't set up: ";

/** The call is a web search that failed because SearXNG isn't reachable or has JSON off. */
export function needsSearchSetup(call: ToolPart): boolean {
  return (
    call.name === "web_search" &&
    call.meta.status === "error" &&
    typeof call.result === "string" &&
    call.result.startsWith(SETUP_PREFIX)
  );
}
