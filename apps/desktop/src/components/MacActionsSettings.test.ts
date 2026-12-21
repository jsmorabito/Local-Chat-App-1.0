// @vitest-environment jsdom
// Settings › Permissions › Mac actions: each group's two switches.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/backend";
import MacActionsSettings from "./MacActionsSettings.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

function setup(cancel = false) {
  const calls: { cmd: string; args: unknown }[] = [];
  const tools = { ...DEFAULT_SETTINGS.tools, macActions: {} as Record<string, unknown> };
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "list_mac_action_groups")
      return [
        { id: "volume", label: "Volume and mute", description: "Read or set the volume." },
        { id: "clipboard", label: "Clipboard", description: "Read and write the clipboard." },
      ];
    if (cmd === "get_settings") return { settings: { ...DEFAULT_SETTINGS, tools }, warnings: [] };
    if (cmd === "set_mac_action") {
      const a = args as { group: string; on: boolean; trusted: boolean };
      if (cancel) return false;
      tools.macActions = { ...tools.macActions, [a.group]: { on: a.on, trusted: a.trusted } };
      return true;
    }
    throw new Error(`unexpected ${cmd}`);
  });
  return calls;
}

describe("MacActionsSettings", () => {
  it("starts with everything off and 'Without asking' unavailable", async () => {
    setup();
    render(MacActionsSettings);
    const offer = await screen.findByRole("switch", { name: "Offer: Volume and mute" });
    expect((offer as HTMLInputElement).checked).toBe(false);
    const quiet = screen.getByRole("switch", { name: "Without asking: Volume and mute" });
    expect((quiet as HTMLInputElement).disabled).toBe(true);
  });

  it("turns a group on, then lets it run without asking", async () => {
    const calls = setup();
    render(MacActionsSettings);
    await userEvent.click(await screen.findByRole("switch", { name: "Offer: Volume and mute" }));
    const quiet = () =>
      screen.getByRole("switch", { name: "Without asking: Volume and mute" }) as HTMLInputElement;
    // The list is drawn again after each change, so look the switch up each time.
    await waitFor(() => expect(quiet().disabled).toBe(false));
    await userEvent.click(quiet());
    await waitFor(() =>
      expect(calls.filter((c) => c.cmd === "set_mac_action").map((c) => c.args)).toEqual([
        { group: "volume", on: true, trusted: false },
        { group: "volume", on: true, trusted: true },
      ]),
    );
  });

  it("draws the switch off again when you cancel the confirm window", async () => {
    setup(true);
    render(MacActionsSettings);
    const offer = await screen.findByRole("switch", { name: "Offer: Volume and mute" });
    await userEvent.click(offer);
    await waitFor(() =>
      expect(
        (screen.getByRole("switch", { name: "Offer: Volume and mute" }) as HTMLInputElement)
          .checked,
      ).toBe(false),
    );
  });
});
