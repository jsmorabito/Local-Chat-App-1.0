// @vitest-environment jsdom
import type { ToolPart } from "@local-chat/chat-format";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/backend";
import { SETUP_PREFIX } from "../lib/searxng";
import ToolGroup from "./ToolGroup.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

const search = (status: string, result: string) =>
  ({
    type: "tool",
    name: "web_search",
    meta: { status },
    input: { query: "atlp 120x" },
    result,
  }) as unknown as ToolPart;

function backend() {
  mockIPC(
    (cmd) => {
      if (cmd === "get_settings") return { settings: DEFAULT_SETTINGS, warnings: [] };
      if (cmd === "test_searxng") return { state: "setup", message: "couldn't reach SearXNG." };
      if (cmd === "searxng_docker_status")
        return { docker: "ready", container: "none", canLaunch: true };
      throw new Error(`unexpected command ${cmd}`);
    },
    { shouldMockEvents: true },
  );
}

describe("a failed web search", () => {
  it("shows the setup card when SearXNG isn't reachable", async () => {
    backend();
    render(ToolGroup, { calls: [search("error", `${SETUP_PREFIX}couldn't reach SearXNG.`)] });
    expect(await screen.findByText("Web search isn't set up yet")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Set up search" })).toBeTruthy();
  });

  it("shows no card for a search that worked or failed some other way", () => {
    backend();
    render(ToolGroup, { calls: [search("ok", "1. A")] });
    expect(screen.queryByText("Web search isn't set up yet")).toBeNull();
    cleanup();
    render(ToolGroup, { calls: [search("error", "SearXNG answered with HTTP 500")] });
    expect(screen.queryByText("Web search isn't set up yet")).toBeNull();
  });
});
