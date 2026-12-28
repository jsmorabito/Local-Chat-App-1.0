// @vitest-environment jsdom
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { NO_EXPERIMENTS, resetMemoryBackend } from "../lib/backend";
import { resetCodeChats } from "../lib/codeChats.svelte";
import { fakeFs } from "../test-support/fake-fs";
import Sidebar from "./Sidebar.svelte";

const session = (n: number, title: string) => ({
  id: `${String(n).padStart(8, "0")}-2222-3333-4444-555555555555`,
  title,
  project: "apollo",
  folder: "/made/up/apollo",
  branch: "main",
  updated: new Date(Date.UTC(2026, 0, n)).toISOString(),
  fromTerminal: false,
});

const chat = (title: string, day: string) =>
  `---\ntype: Chat\nid: ${title}\ntitle: ${title}\nupdated: 2026-01-${day}T00:00:00Z\n---\n`;

describe("code chats in the sidebar (mocked IPC)", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
    resetMemoryBackend();
    resetCodeChats();
  });

  function setup(sessions: unknown[], on = true) {
    const fs = fakeFs(undefined, {
      settings: { experimental: { ...NO_EXPERIMENTS, codeChats: on } },
      extra: (cmd) => {
        if (cmd === "code_chats_list") return sessions;
        if (cmd === "code_chats_status") return { "00000003-2222-3333-4444-555555555555": "busy" };
        if (cmd === "code_chats_search")
          return [{ id: "00000001-2222-3333-4444-555555555555", snippet: "the heat shield" }];
        throw new Error(`unexpected ${cmd}`);
      },
    });
    fs.files.set("lib-1/Older.md", chat("Older", "02"));
    fs.files.set("lib-1/Newer.md", chat("Newer", "04"));
    render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });
    return fs;
  }

  it("lists them with your chats, latest first, and shows which is working", async () => {
    setup([session(3, "Fix the timer"), session(1, "Dock the ship")]);
    const list = await screen.findByRole("list", { name: "Chat list" });
    await within(list).findByText("Fix the timer");
    await within(list).findByText("Newer");
    const titles = within(list)
      .getAllByRole("link")
      .map((a) => a.textContent?.trim() ?? "");
    const order = ["Newer", "Fix the timer", "Older", "Dock the ship"];
    expect(titles.map((t) => order.find((o) => t.startsWith(o)))).toEqual(order);
    expect(await within(list).findByRole("img", { name: "Working" })).toBeTruthy();
  });

  it("shows only the latest until you ask for more", async () => {
    setup(Array.from({ length: 31 }, (_, i) => session(31 - i, `Session ${31 - i}`)));
    const more = await screen.findByRole("button", { name: "Show more code chats (1)" });
    expect(screen.queryByText("Session 1")).toBeNull();
    await userEvent.click(more);
    expect(screen.getByText("Session 1")).toBeTruthy();
  });

  it("searches their titles and what was said", async () => {
    setup([session(3, "Fix the timer"), session(1, "Dock the ship")]);
    await userEvent.click(await screen.findByRole("button", { name: "Search" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search chats" }), "shield");
    const results = await screen.findByRole("list", { name: "Code chat results" });
    expect(await within(results).findByText("the heat shield")).toBeTruthy();
    expect(within(results).getByText("Dock the ship")).toBeTruthy();
    expect(within(results).queryByText("Fix the timer")).toBeNull();
  });

  it("shows none while the switch is off", async () => {
    const fs = setup([session(3, "Fix the timer")], false);
    await screen.findByText("Newer");
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("Fix the timer")).toBeNull();
    expect(fs.calls.some((c) => c.cmd.startsWith("code_chats"))).toBe(false);
  });
});
