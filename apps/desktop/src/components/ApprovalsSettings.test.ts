// @vitest-environment jsdom
// Settings › Permissions › Approvals you've given: the list, and taking each one back.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, NO_EXPERIMENTS } from "../lib/backend";
import ApprovalsSettings from "./ApprovalsSettings.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

function setup(given: unknown, alwaysOn = true) {
  const calls: { cmd: string; args: unknown }[] = [];
  let current = given;
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "get_settings")
      return {
        settings: {
          ...DEFAULT_SETTINGS,
          experimental: { ...NO_EXPERIMENTS, alwaysAllowCommands: alwaysOn },
        },
        warnings: [],
      };
    if (cmd === "list_approvals") return current;
    if (cmd === "remove_command_pattern") {
      current = { ...(current as object), commandPatterns: [] };
      return null;
    }
    if (cmd === "set_mcp_tool") return [];
    throw new Error(`unexpected ${cmd}`);
  });
  return calls;
}

describe("ApprovalsSettings", () => {
  it("says so when nothing was trusted", async () => {
    setup({ commandPatterns: [], mcpAlways: [], mcpNever: [] });
    render(ApprovalsSettings);
    expect(await screen.findByText("Nothing yet")).toBeTruthy();
  });

  it("says saved command patterns aren't used while Always allow is off", async () => {
    setup({ commandPatterns: ["git status"], mcpAlways: [], mcpNever: [] }, false);
    render(ApprovalsSettings);
    expect(await screen.findByText(/aren't used and those commands ask/)).toBeTruthy();
    expect(screen.getByText("Commands that start with git status")).toBeTruthy();
  });

  it("says nothing about it while Always allow is on", async () => {
    setup({ commandPatterns: ["git status"], mcpAlways: [], mcpNever: [] });
    render(ApprovalsSettings);
    await screen.findByText("Commands that start with git status");
    expect(screen.queryByText(/aren't used and those commands ask/)).toBeNull();
  });

  it("removes a command pattern", async () => {
    const calls = setup({ commandPatterns: ["git status"], mcpAlways: [], mcpNever: [] });
    render(ApprovalsSettings);
    expect(await screen.findByText("Commands that start with git status")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.getByText("Nothing yet")).toBeTruthy());
    expect(calls.find((c) => c.cmd === "remove_command_pattern")?.args).toEqual({
      pattern: "git status",
    });
  });

  it("takes back an always-allowed tool and turns a refused one on", async () => {
    const tool = (name: string) => ({ serverId: "s1", serverName: "Tasks", tool: name });
    const calls = setup({
      commandPatterns: [],
      mcpAlways: [tool("add_task")],
      mcpNever: [tool("delete_all")],
    });
    render(ApprovalsSettings);
    await userEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await userEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    const sets = calls.filter((c) => c.cmd === "set_mcp_tool").map((c) => c.args);
    expect(sets).toEqual([
      { serverId: "s1", tool: "add_task", enabled: null, trusted: false },
      { serverId: "s1", tool: "delete_all", enabled: true, trusted: null },
    ]);
  });
});
