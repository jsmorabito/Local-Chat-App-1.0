// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import Markdown from "./Markdown.svelte";

describe("markdown component", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  it("copies a code block's text", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    render(Markdown, { text: "```js\nconsole.log(1)\n```" });
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(write).toHaveBeenCalledWith("console.log(1)\n");
    await waitFor(() => expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy());
  });

  it("opens a Settings link in the main window from a small window, or goes there in the main one", async () => {
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      return null;
    });
    render(Markdown, { text: "Turn it on in [Settings](#/settings/permissions)." });
    document.documentElement.classList.add("quick-window");
    await userEvent.click(screen.getByRole("link", { name: "Settings" }));
    document.documentElement.classList.remove("quick-window");
    expect(calls.find((c) => c.cmd === "open_route_in_main_window")?.args).toEqual({
      route: "#/settings/permissions",
    });
    await userEvent.click(screen.getByRole("link", { name: "Settings" }));
    expect(location.hash).toBe("#/settings/permissions");
  });

  it("shows a linked chat as a chip that opens it, with a card on hover", async () => {
    const { forgetChatIndex } = await import("../lib/chatLinks");
    forgetChatIndex();
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "list_chats")
        return {
          chats: [
            {
              libraryId: "lib-1",
              libraryLabel: "App Chats",
              path: "LLM Chats/trip.md",
              frontmatter:
                'type: Chat\ntitle: "Trip planning"\nupdated: "2026-11-24T23:05:00.000Z"',
              modifiedMs: null,
            },
          ],
          problems: [],
        };
      return null;
    });
    document.documentElement.classList.add("quick-window");
    try {
      const user = userEvent.setup();
      const { rerender } = render(Markdown, {
        text: "Try [[LLM Chats/trip.md|the trip one]] or [[Notes/Apollo]].",
      });
      const chip = await screen.findByRole("link", { name: "Open chat: Trip planning" });
      // The chat's own title, not the model's words; a note that isn't a chat stays plain.
      expect(chip.textContent).toBe("Trip planning");
      expect(screen.queryByRole("link", { name: /Apollo/ })).toBeNull();
      await user.hover(chip);
      const card = await screen.findByRole("tooltip");
      expect(card.textContent).toContain("Trip planning");
      expect(card.textContent).toContain("Click to open in the main window");
      // The reply re-renders (it's streaming): the card under the old chip goes away.
      await rerender({ text: "Try [[LLM Chats/trip.md|the trip one]] or [[Notes/Apollo]]. More" });
      await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
      await user.click(await screen.findByRole("link", { name: "Open chat: Trip planning" }));
      expect(calls).toContainEqual({
        cmd: "open_in_main_window",
        args: { chatKey: "lib-1/LLM Chats/trip.md" },
      });
    } finally {
      document.documentElement.classList.remove("quick-window");
    }
  });

  it("opens web links through Rust instead of navigating the window", async () => {
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      return null;
    });
    const before = location.href;
    render(Markdown, { text: "[docs](https://example.com/docs)" });
    await userEvent.click(screen.getByRole("link", { name: "docs" }));
    expect(calls).toEqual([{ cmd: "open_link", args: { url: "https://example.com/docs" } }]);
    expect(location.href).toBe(before);
  });

  it("shows a link to an issue as a chip that opens it in the browser", async () => {
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      return null;
    });
    const url = "https://tasks.example.com/issue/TAS-4";
    render(Markdown, { text: `Made [TAS-4](${url}) and https://example.com/docs.` });
    const chip = screen.getByRole("link", { name: "Open task: TAS-4" });
    expect(chip.classList.contains("task-chip")).toBe(true);
    expect(chip.textContent).toBe("TAS-4");
    expect(screen.getByRole("link", { name: "https://example.com/docs" })).toBeTruthy();
    await userEvent.click(chip);
    expect(calls).toEqual([{ cmd: "open_link", args: { url } }]);
  });

  it("gives an issue chip its status icon and title from the chat's tool results", () => {
    const issues = new Map([
      [
        "TAS-4",
        {
          identifier: "TAS-4",
          title: "In-app plugins",
          state: { name: "Backlog", type: "backlog", color: "#8a919e" },
        },
      ],
    ]);
    render(Markdown, { text: "[TAS-4](https://tasks.example.com/issue/TAS-4)", issues });
    const chip = screen.getByRole("link", { name: "Open task: TAS-4 In-app plugins" });
    expect(chip.textContent).toBe("TAS-4 In-app plugins");
    expect(chip.querySelector("svg.issue-icon")).toBeTruthy();
  });

  it("draws an issue chip again once the issue is known", async () => {
    const text = "[TAS-4](https://tasks.example.com/issue/TAS-4)";
    const { rerender } = render(Markdown, { text, issues: new Map() });
    expect(screen.getByRole("link", { name: "Open task: TAS-4" }).textContent).toBe("TAS-4");
    await rerender({
      text,
      issues: new Map([["TAS-4", { identifier: "TAS-4", title: "In-app plugins" }]]),
    });
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Open task: TAS-4 In-app plugins" })).toBeTruthy(),
    );
  });
});
