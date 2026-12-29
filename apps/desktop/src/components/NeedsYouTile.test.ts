// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetApprovals } from "../lib/approvals";
import { DEFAULT_SETTINGS } from "../lib/backend";
import { hold, resetHeld } from "../lib/heldResults";
import { shareWaiting } from "../lib/needsYou";
import NeedsYouTile from "./NeedsYouTile.svelte";

const run = new Date().toISOString();

beforeEach(() => {
  localStorage.clear();
  mockWindows("main");
  mockIPC(
    (cmd) => {
      if (cmd === "get_settings") {
        return {
          settings: {
            ...DEFAULT_SETTINGS,
            libraries: [{ id: "lib-1", label: "Agent", path: "/x" }],
            agentLibrary: "lib-1",
            experimental: { ...DEFAULT_SETTINGS.experimental, schedules: true },
          },
          problems: [],
        };
      }
      if (cmd === "list_schedules") {
        return [
          {
            path: "Schedules/brief.md",
            text: `---\nname: "Morning brief"\nlast-run: "${run}"\nlast-chat: "lib-1/b.md"\n---\nGo`,
          },
        ];
      }
      if (cmd === "list_chats") return { chats: [], problems: [] };
      return null;
    },
    { shouldMockEvents: true },
  );
});

afterEach(() => {
  cleanup();
  resetHeld();
  resetApprovals();
  clearMocks();
  localStorage.clear();
});

describe("the Needs you widget", () => {
  it("shows what was already waiting when it opened, until it is answered", async () => {
    const stop = shareWaiting();
    const stopped = new AbortController();
    const held = hold(
      { chatKey: "lib-1/Plan.md", tool: "web_fetch", reason: "r", signals: [], result: "x" },
      stopped.signal,
    );
    render(NeedsYouTile);

    const row = await screen.findByRole("link", { name: /Plan/ });
    expect(row.textContent).toContain("Held a result for you");
    stopped.abort();
    await held;
    await waitFor(() => expect(screen.queryByRole("link", { name: /Plan/ })).toBeNull());
    stop();
  });

  it("lists a finished scheduled run until you dismiss it", async () => {
    render(NeedsYouTile);
    await fireEvent.click(await screen.findByRole("button", { name: "Dismiss Morning brief" }));
    expect(screen.getByText("Nothing needs you.")).toBeTruthy();
    cleanup();

    render(NeedsYouTile);
    expect(await screen.findByText("Nothing needs you.")).toBeTruthy();
  });
});
