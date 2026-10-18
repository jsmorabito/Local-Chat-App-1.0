// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../lib/backend";
import ChatFolderSetup from "./ChatFolderSetup.svelte";

describe("first-load chat folder prompt", () => {
  let settings: Settings;
  let calls: string[];

  beforeEach(() => {
    sessionStorage.clear();
    calls = [];
    settings = { ...DEFAULT_SETTINGS, libraries: [] };
    mockIPC((cmd) => {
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
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toContain("use_default_chat_folder");
  });

  it("stays open if the folder picker is cancelled", async () => {
    render(ChatFolderSetup);
    await userEvent.click(await screen.findByRole("button", { name: "Choose another…" }));
    await waitFor(() => expect(calls).toContain("choose_library_folder"));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("does not show when a library already exists", async () => {
    settings = {
      ...settings,
      libraries: [{ id: "lib-1", label: "Vault", path: "/Users/x/Vault" }],
    };
    render(ChatFolderSetup);
    await waitFor(() => expect(calls).toContain("get_settings"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
