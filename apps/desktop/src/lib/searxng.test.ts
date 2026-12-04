import type { ToolPart } from "@local-chat/chat-format";
import { describe, expect, it } from "vitest";
import { needsSearchSetup, SETUP_PREFIX } from "./searxng";

const call = (name: string, status: string, result?: string) =>
  ({ name, meta: { status }, result }) as unknown as ToolPart;

describe("needsSearchSetup", () => {
  it("is true for a web search that failed because SearXNG isn't there", () => {
    expect(needsSearchSetup(call("web_search", "error", `${SETUP_PREFIX}couldn't reach it`))).toBe(
      true,
    );
  });
  it("is false for other failures, other tools and successes", () => {
    expect(needsSearchSetup(call("web_search", "error", "SearXNG answered with HTTP 500"))).toBe(
      false,
    );
    expect(needsSearchSetup(call("web_search", "ok", SETUP_PREFIX))).toBe(false);
    expect(needsSearchSetup(call("run_command", "error", SETUP_PREFIX))).toBe(false);
    expect(needsSearchSetup(call("web_search", "error"))).toBe(false);
  });
});
