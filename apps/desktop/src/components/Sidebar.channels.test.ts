// @vitest-environment jsdom
// Channels in the sidebar: the Everything (main) thread, adding channels, and making a chat one.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_EXPERIMENTS } from "../lib/backend";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import Sidebar from "./Sidebar.svelte";

const chat = (title: string, id: string, tags = ["llm-chats"]) => `---
type: Chat
title: "${title}"
created: "2026-11-01T09:00:00.000Z"
updated: "2026-11-01T09:00:00.000Z"
tags:
${tags.map((t) => `  - ${t}`).join("\n")}
chat-format: 1
id: "${id}"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_a1b2c3d4","time":"2026-11-01T09:00:00.000Z"} -->
Hello
`;

describe("channels in the sidebar", () => {
  let fs: FakeFs;

  beforeEach(() => {
    window.location.hash = "";
    fs = fakeFs([{ id: "lib-1", label: "App Chats", path: "/x/App" }], {
      // Channels are an experimental switch, off until turned on.
      settings: { experimental: { ...NO_EXPERIMENTS, channels: true } },
      extra: (cmd) => (cmd === "list_projects" ? { projects: [], problems: [] } : null),
    });
    fs.files.set("lib-1/alpha.md", chat("Alpha", "id-alpha"));
  });
  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
    vi.restoreAllMocks();
  });

  const renderSidebar = () => render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });
  const tagged = (tag: string) => [...fs.files].filter(([, text]) => text.includes(`  - ${tag}\n`));

  it("makes the main thread once, even when Everything is clicked twice", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const button = await screen.findByRole("button", { name: "Everything" });
    await Promise.all([user.click(button), user.click(button)]);
    await waitFor(() => expect(tagged("quick-main").length).toBe(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(tagged("quick-main").length).toBe(1);
    expect(await screen.findByRole("list", { name: "Everything" })).toBeTruthy();
  });

  it("adds a channel by name, shows it under Channels and opens it", async () => {
    const user = userEvent.setup();
    renderSidebar();
    await user.click(await screen.findByRole("button", { name: "Add channel" }));
    await user.type(screen.getByRole("textbox", { name: "Channel name" }), "Hiring{Enter}");
    await waitFor(() => expect(tagged("channel").length).toBe(1));
    const channels = await screen.findByRole("list", { name: "Channels" });
    expect(within(channels).getByText("Hiring")).toBeTruthy();
    expect(window.location.hash).toContain("chat/");
    // The independent chat stays in the Chats list.
    expect(within(screen.getByRole("list", { name: "Chat list" })).getByText("Alpha")).toBeTruthy();
  });

  it("makes a chat a channel and back, without touching its updated time", async () => {
    const user = userEvent.setup();
    renderSidebar();
    await user.click(await screen.findByRole("button", { name: "Actions for Alpha" }));
    await user.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: /^Make channel/ }),
    );
    await waitFor(() => expect(fs.files.get("lib-1/alpha.md")).toContain("  - channel"));
    expect(fs.files.get("lib-1/alpha.md")).toContain('updated: "2026-11-01T09:00:00.000Z"');
    const channels = await screen.findByRole("list", { name: "Channels" });
    expect(within(channels).getByText("Alpha")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Actions for Alpha" }));
    await user.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: /^Remove from channels/ }),
    );
    await waitFor(() => expect(fs.files.get("lib-1/alpha.md")).not.toContain("  - channel"));
  });

  it("offers no channel, rename or archive actions on the Everything row", async () => {
    const user = userEvent.setup();
    fs.files.set("lib-1/main.md", chat("Main", "id-main", ["llm-chats", "quick-main"]));
    renderSidebar();
    await user.click(await screen.findByRole("button", { name: "Actions for Main" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: /channel/i })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: /^Rename/ })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: /^Archive/ })).toBeNull();
  });
});
