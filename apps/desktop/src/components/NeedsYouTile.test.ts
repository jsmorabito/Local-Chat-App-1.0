// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replyEnded, replyStarted, resetActivity } from "../lib/activity";
import { resetApprovals } from "../lib/approvals";
import { emit } from "@tauri-apps/api/event";
import { DEFAULT_SETTINGS } from "../lib/backend";
import { codeChats, resetCodeChats } from "../lib/codeChats.svelte";
import { hold, resetHeld } from "../lib/heldResults";
import { shareWaiting } from "../lib/needsYou";
import NeedsYouTile from "./NeedsYouTile.svelte";

const run = new Date().toISOString();
const finished = Date.now() - 1000;
let codeStatus = "";
let asking: string[] = [];
let names: string[] = [];
let openIn: string | undefined;
let opened: unknown[] = [];

beforeEach(() => {
  localStorage.clear();
  codeStatus = "";
  asking = [];
  names = ["Plan.md"];
  openIn = undefined;
  opened = [];
  mockWindows("main");
  mockIPC(
    (cmd, args) => {
      if (cmd === "get_settings") {
        return {
          settings: {
            ...DEFAULT_SETTINGS,
            codeChatsOpenIn: openIn,
            libraries: [{ id: "lib-1", label: "Agent", path: "/x" }],
            agentLibrary: "lib-1",
            experimental: { ...DEFAULT_SETTINGS.experimental, schedules: true, codeChats: true },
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
      if (cmd === "code_chats_list") {
        return [
          { id: "s1", title: "Fix the build", folder: "/x", project: "x", updated: finished },
        ];
      }
      if (cmd === "code_chats_status") return { s1: codeStatus };
      if (cmd === "code_chats_finished") return codeStatus === "idle" ? { s1: finished } : {};
      if (cmd === "code_chats_asking") return asking;
      if (cmd === "code_chats_marks") return {};
      if (cmd === "code_chats_open") opened.push(args);
      if (cmd === "list_chats") {
        const chats = names.map((path) => ({
          libraryId: "lib-1",
          libraryLabel: "Agent",
          path,
          frontmatter: "",
          modifiedMs: 0,
        }));
        return { chats, problems: [] };
      }
      return null;
    },
    { shouldMockEvents: true },
  );
});

afterEach(() => {
  cleanup();
  resetHeld();
  resetApprovals();
  resetActivity();
  resetCodeChats();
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

  it("shows a chat as working, then as finished until you dismiss it", async () => {
    const stop = shareWaiting();
    replyStarted("lib-1/Plan.md");
    render(NeedsYouTile);

    const row = await screen.findByRole("link", { name: /Plan/ });
    expect(row.textContent).toContain("Working");
    replyEnded("lib-1/Plan.md");
    await screen.findByRole("link", { name: /Plan Reply finished/ });
    await fireEvent.click(screen.getByRole("button", { name: "Dismiss Plan" }));
    expect(screen.queryByRole("link", { name: /Plan/ })).toBeNull();
    stop();
  });

  it("shows a code chat that is working", async () => {
    codeStatus = "busy";
    render(NeedsYouTile);
    const row = await screen.findByRole("link", { name: /Fix the build/ });
    expect(row.textContent).toContain("Code chat working");
  });

  it("opens a code chat in the app you chose", async () => {
    codeStatus = "busy";
    openIn = "desktop";
    render(NeedsYouTile);
    const row = await screen.findByRole("link", { name: /Fix the build/ });
    await waitFor(() => expect(codeChats.openIn).toBe("desktop"));
    await fireEvent.click(row);
    expect(opened).toEqual([{ id: "s1", target: "desktop" }]);
    expect(location.hash).toBe("");
  });

  it("lists a code chat that asked you something until you dismiss it", async () => {
    codeStatus = "idle";
    asking = ["s1"];
    render(NeedsYouTile);
    await screen.findByRole("link", { name: /Fix the build Code chat asked you a question/ });
    expect(screen.queryByText("Code chat finished")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Dismiss Fix the build" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: /Fix the build/ })).toBeNull());
  });

  it("lists a finished code chat until you dismiss it", async () => {
    codeStatus = "idle";
    render(NeedsYouTile);
    await fireEvent.click(await screen.findByRole("button", { name: "Dismiss Fix the build" }));
    expect(screen.queryByRole("link", { name: /Fix the build/ })).toBeNull();
  });

  const say = (window: string, at: number) =>
    emit("waiting-here", {
      window,
      items: [{ chatKey: "lib-1/Plan.md", kind: "finished", at }],
    });

  it("lists a chat two windows report once", async () => {
    render(NeedsYouTile);
    await screen.findByRole("link", { name: /Morning brief/ });
    await say("main", 1);
    await say("action", 2);
    await waitFor(() => expect(screen.getAllByRole("link", { name: /Plan/ })).toHaveLength(1));
  });

  it("leaves out a finished chat that no longer exists", async () => {
    names = [];
    render(NeedsYouTile);
    await screen.findByRole("link", { name: /Morning brief/ });
    await say("main", 1);
    await waitFor(() => expect(screen.queryByRole("link", { name: /Plan/ })).toBeNull());
  });

  it("drops the rows of a window that no longer answers", async () => {
    render(NeedsYouTile);
    await screen.findByRole("link", { name: /Morning brief/ });
    await say("gone", 1);
    await screen.findByRole("link", { name: /Plan/ });
    vi.useFakeTimers();
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(2_000);
    vi.useRealTimers();
    await waitFor(() => expect(screen.queryByRole("link", { name: /Plan/ })).toBeNull());
  });
});
