// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Sidebar from "../components/Sidebar.svelte";
import { DEFAULT_SETTINGS, type Library, type Settings } from "../lib/backend";
import SettingsPage from "./Settings.svelte";

const lib = (id: string, label: string, path: string): Library => ({ id, label, path });

describe("libraries", () => {
  let settings: Settings;
  let calls: { cmd: string; args: unknown }[];
  let pickResult: Library | null;

  beforeEach(() => {
    calls = [];
    settings = {
      ...DEFAULT_SETTINGS,
      libraries: [lib("lib-1", "Dev Vault", "/Users/x/Dev Vault")],
    };
    pickResult = lib("lib-2", "App Chats", "/Users/x/App Chats");
    mockIPC(
      (cmd, args) => {
        calls.push({ cmd, args });
        switch (cmd) {
          case "get_settings":
            return { settings, warnings: [] };
          case "secret_storage_status":
            return { backend: "keychain", warning: null };
          case "choose_library_folder": {
            if (!pickResult) return null;
            const { role } = args as { role: Library["role"] };
            settings = { ...settings, libraries: [...settings.libraries, { ...pickResult, role }] };
            return settings;
          }
          case "relabel_library": {
            const { id, label } = args as { id: string; label: string };
            settings = {
              ...settings,
              libraries: settings.libraries.map((l) => (l.id === id ? { ...l, label } : l)),
            };
            return settings;
          }
          case "remove_library": {
            const { id } = args as { id: string };
            settings = { ...settings, libraries: settings.libraries.filter((l) => l.id !== id) };
            return settings;
          }
          case "list_chats":
            return {
              chats: [
                {
                  libraryId: "lib-1",
                  libraryLabel: "Dev Vault",
                  path: "LLM Chats/saturn.md",
                  frontmatter:
                    'type: Chat\ntitle: "Saturn V stages"\nupdated: "2026-10-16T09:00:00Z"\nid: "t1"\n',
                  modifiedMs: 1,
                },
                {
                  libraryId: "lib-1",
                  libraryLabel: "Dev Vault",
                  path: "LLM Chats/saturn-branch-2.md",
                  frontmatter:
                    'type: Chat\ntitle: "Saturn V stages"\nupdated: "2026-10-16T10:00:00Z"\nid: "b1"\nbranch:\n  root: "t1"\n  parent: "t1"\n  at: "m_1"\n',
                  modifiedMs: 1,
                },
                {
                  libraryId: "lib-2",
                  libraryLabel: "App Chats",
                  path: "hello.md",
                  frontmatter: 'type: Chat\ntitle: "Hello"\nupdated: "2026-10-15T09:00:00Z"\n',
                  modifiedMs: 1,
                },
              ],
              problems: [
                { libraryId: "lib-3", message: "The approved folder /gone no longer exists" },
              ],
            };
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
      { shouldMockEvents: true },
    );
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  it("lists library folders and adds one through the native picker", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "libraries" });
    const list = await screen.findByRole("group", { name: "Chat folders" });
    expect(within(list).getByDisplayValue("Dev Vault")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add chat folder…" }));
    await waitFor(() => expect(within(list).getByDisplayValue("App Chats")).toBeTruthy());
    // The webview never sends a path: the picker runs in Rust.
    expect(calls.find((c) => c.cmd === "choose_library_folder")?.args).toEqual({ role: "chats" });
  });

  it("adds a vault, separate from the chat folders", async () => {
    pickResult = lib("lib-2", "Work", "/Users/x/Work");
    const user = userEvent.setup();
    render(SettingsPage, { section: "libraries" });
    await screen.findByRole("group", { name: "Chat folders" });
    expect(screen.getByText(/No vaults yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add vault…" }));
    const vaults = await screen.findByRole("group", { name: "Vaults" });
    expect(within(vaults).getByDisplayValue("Work")).toBeTruthy();
    expect(calls.find((c) => c.cmd === "choose_library_folder")?.args).toEqual({ role: "vault" });
    const chats = screen.getByRole("group", { name: "Chat folders" });
    expect(within(chats).queryByDisplayValue("Work")).toBeNull();
  });

  it("does nothing when the picker is cancelled", async () => {
    pickResult = null;
    const user = userEvent.setup();
    render(SettingsPage, { section: "libraries" });
    await screen.findByRole("group", { name: "Chat folders" });
    await user.click(screen.getByRole("button", { name: "Add chat folder…" }));
    expect(screen.getAllByRole("textbox", { name: "Label" })).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renames a library", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "libraries" });
    const input = await screen.findByDisplayValue("Dev Vault");
    await user.clear(input);
    await user.type(input, "Vault{Tab}");
    expect(calls.find((c) => c.cmd === "relabel_library")?.args).toEqual({
      id: "lib-1",
      label: "Vault",
    });
  });

  it("asks before removing a library, and keeps it if declined", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "libraries" });
    await screen.findByDisplayValue("Dev Vault");
    await user.click(screen.getByRole("button", { name: "Remove Dev Vault" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/stay on disk/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Keep folder" }));
    expect(calls.some((c) => c.cmd === "remove_library")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Remove Dev Vault" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Remove folder" }));
    await waitFor(() => expect(screen.getByText("No chat folders yet.")).toBeTruthy());
  });

  it("shows chats from every library in the sidebar, one per thread, with problems", async () => {
    render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });
    const list = await screen.findByRole("list", { name: "Chat list" });
    const links = await within(list).findAllByRole("link");
    // No library tag on each row: every chat is on this computer for now.
    expect(links.map((l) => l.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "Saturn V stages 2 branches",
      "Hello",
    ]);
    expect(links[0]!.getAttribute("href")).toBe(
      "#/chat/" + encodeURIComponent("lib-1/LLM Chats/saturn-branch-2.md"),
    );
    expect(screen.getByText(/no longer exists/)).toBeTruthy();
  });

  it("reloads the sidebar when libraries change", async () => {
    const user = userEvent.setup();
    render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });
    await screen.findByRole("list", { name: "Chat list" });
    const before = calls.filter((c) => c.cmd === "list_chats").length;
    cleanup();
    render(SettingsPage, { section: "libraries" });
    render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });
    await screen.findAllByRole("list", { name: "Chat list" });
    await user.click(await screen.findByRole("button", { name: "Add chat folder…" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.cmd === "list_chats").length).toBeGreaterThan(before + 1),
    );
  });
});
