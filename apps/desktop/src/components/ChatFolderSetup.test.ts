// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, LIBRARIES_CHANGED, type Settings } from "../lib/backend";
import ChatFolderSetup from "./ChatFolderSetup.svelte";

describe("first-load chat folder prompt", () => {
  let settings: Settings;
  let calls: string[];

  beforeEach(() => {
    sessionStorage.clear();
    calls = [];
    settings = { ...DEFAULT_SETTINGS, libraries: [] };
    mockIPC((cmd, args) => {
      calls.push(cmd);
      switch (cmd) {
        case "get_settings":
          return { settings, warnings: [] };
        case "default_chat_folder":
          return "/Users/x/Documents/Local Chat";
        case "use_default_chat_folder":
          settings = {
            ...settings,
            libraries: [
              { id: "lib-1", label: "Local Chat", path: "/Users/x/Documents/Local Chat" },
            ],
          };
          return settings;
        case "choose_library_folder":
          return null;
        case "update_settings":
        case "save_settings":
          settings = (args as { settings: Settings }).settings;
          return settings;
      }
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("offers the default folder when there are no libraries, and keeps it on request", async () => {
    render(ChatFolderSetup);
    expect(await screen.findByText("/Users/x/Documents/Local Chat")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Keep this folder" }));
    // Then the agent folder, which is required.
    expect(await screen.findByRole("dialog", { name: "Choose your agent folder" })).toBeTruthy();
    expect(calls).toContain("use_default_chat_folder");
  });

  it("stays open if the folder picker is cancelled", async () => {
    render(ChatFolderSetup);
    await userEvent.click(await screen.findByRole("button", { name: "Choose another…" }));
    await waitFor(() => expect(calls).toContain("choose_library_folder"));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("requires an agent folder, with no way to put it off", async () => {
    settings = {
      ...settings,
      libraries: [{ id: "lib-1", label: "Vault", path: "/Users/x/Vault" }],
    };
    render(ChatFolderSetup);
    expect(await screen.findByRole("dialog", { name: "Choose your agent folder" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    // No way to close it, and Tab stays inside.
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    for (let i = 0; i < 4; i++) {
      await userEvent.tab();
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    }
    await userEvent.click(screen.getByRole("button", { name: "Use Vault" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((settings as Settings & { agentLibrary?: string }).agentLibrary).toBe("lib-1");
  });

  it("asks again if the agent folder is removed", async () => {
    settings = {
      ...settings,
      agentLibrary: "lib-1",
      libraries: [{ id: "lib-1", label: "Vault", path: "/Users/x/Vault" }],
    } as Settings;
    render(ChatFolderSetup);
    await waitFor(() => expect(calls).toContain("get_settings"));
    settings = {
      ...settings,
      libraries: [{ id: "lib-2", label: "Other", path: "/Users/x/Other" }],
    };
    window.dispatchEvent(new Event(LIBRARIES_CHANGED));
    expect(await screen.findByRole("dialog", { name: "Choose your agent folder" })).toBeTruthy();
  });

  it("does not show when both folders are set", async () => {
    settings = {
      ...settings,
      agentLibrary: "lib-1",
      libraries: [{ id: "lib-1", label: "Vault", path: "/Users/x/Vault" }],
    };
    render(ChatFolderSetup);
    await waitFor(() => expect(calls).toContain("get_settings"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
