// @vitest-environment jsdom
// Settings › Permissions › Open apps: Offer, Without asking, any app or only these, and the list.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/backend";
import OpenAppsSettings from "./OpenAppsSettings.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

function setup(cancel = false) {
  const calls: { cmd: string; args: unknown }[] = [];
  const tools = { ...DEFAULT_SETTINGS.tools };
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "get_settings") return { settings: { ...DEFAULT_SETTINGS, tools }, warnings: [] };
    if (cmd === "set_open_apps") {
      if (cancel) return false;
      const a = args as { on: boolean; trusted: boolean; any: boolean };
      tools.openAppsOn = a.on;
      tools.openAppsTrusted = a.trusted;
      tools.openAppsAny = a.any;
      return true;
    }
    if (cmd === "add_open_app") {
      tools.openApps = [...tools.openApps, (args as { name: string }).name];
      return true;
    }
    if (cmd === "remove_open_app") {
      tools.openApps = [];
      return null;
    }
    throw new Error(`unexpected ${cmd}`);
  });
  return calls;
}

const offer = () => screen.getByRole("switch", { name: "Offer: Open apps" }) as HTMLInputElement;
const quiet = () =>
  screen.getByRole("switch", { name: "Without asking: Open apps" }) as HTMLInputElement;

describe("OpenAppsSettings", () => {
  it("starts off, with 'Without asking' unavailable and no list", async () => {
    setup();
    render(OpenAppsSettings);
    await screen.findByRole("switch", { name: "Offer: Open apps" });
    expect(offer().checked).toBe(false);
    expect(quiet().disabled).toBe(true);
    expect(screen.queryByText("Which apps")).toBeNull();
  });

  it("offers first; the list only shows once it runs without asking", async () => {
    const calls = setup();
    render(OpenAppsSettings);
    await userEvent.click(await screen.findByRole("switch", { name: "Offer: Open apps" }));
    await waitFor(() => expect(quiet().disabled).toBe(false));
    expect(screen.queryByText("Which apps")).toBeNull();
    await userEvent.click(quiet());
    expect(await screen.findByText("Add an app")).toBeTruthy();
    expect(calls.filter((c) => c.cmd === "set_open_apps").map((c) => c.args)).toEqual([
      { on: true, trusted: false, any: false },
      { on: true, trusted: true, any: false },
    ]);
  });

  it("adds an app and removes it", async () => {
    const calls = setup();
    render(OpenAppsSettings);
    await userEvent.click(await screen.findByRole("switch", { name: "Offer: Open apps" }));
    await waitFor(() => expect(quiet().disabled).toBe(false));
    await userEvent.click(quiet());
    await userEvent.type(await screen.findByRole("textbox"), "  Obsidian ");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Opens without asking, along with its own links.")).toBeTruthy();
    expect(calls.find((c) => c.cmd === "add_open_app")?.args).toEqual({ name: "Obsidian" });
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove" })).toBeNull());
  });

  it("hides the list when any app is chosen", async () => {
    const calls = setup();
    render(OpenAppsSettings);
    await userEvent.click(await screen.findByRole("switch", { name: "Offer: Open apps" }));
    await waitFor(() => expect(quiet().disabled).toBe(false));
    await userEvent.click(quiet());
    await userEvent.click(await screen.findByRole("radio", { name: "Any app" }));
    await waitFor(() => expect(screen.queryByText("Add an app")).toBeNull());
    expect(calls.filter((c) => c.cmd === "set_open_apps").pop()?.args).toEqual({
      on: true,
      trusted: true,
      any: true,
    });
  });

  it("draws the switch off again when you cancel the confirm window", async () => {
    setup(true);
    render(OpenAppsSettings);
    await userEvent.click(await screen.findByRole("switch", { name: "Offer: Open apps" }));
    await waitFor(() => expect(offer().checked).toBe(false));
  });
});
