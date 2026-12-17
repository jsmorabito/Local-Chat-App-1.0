// @vitest-environment jsdom
// The assistant opening a page in the built-in browser shows it as a tab in the side panel, and
// closing the browser takes the tab away.
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.svelte";
import { closeBrowserTab, closePanel, openTab, sidePanel } from "./lib/sidePanel.svelte";
import { fakeFs } from "./test-support/fake-fs";

describe("the browser in the side panel", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    window.location.hash = "";
    sidePanel.tabs = [];
    fakeFs(undefined, {
      extra: (cmd) => {
        if (cmd === "browser_pane_bounds" || cmd === "browser_pane_hide") return null;
        throw new Error(`unexpected ${cmd}`);
      },
    });
  });
  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
    closeBrowserTab();
    closePanel();
    vi.unstubAllGlobals();
  });

  it("opens the panel on a Browser tab when the assistant opens a page, and closes it again", async () => {
    render(App);
    await screen.findByRole("navigation", { name: "Chats" });
    expect(screen.queryByLabelText("Side panel")).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    await emit("browser-pane", { open: true });
    expect(await screen.findByRole("tab", { name: "Browser", selected: true })).toBeTruthy();
    await emit("browser-pane", { open: false });
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull());
  });

  it("takes the tab over from a page that was showing", async () => {
    openTab({ libraryId: "lib-1", path: "Artifacts/plan.html", title: "Plan" });
    render(App);
    await screen.findByRole("tab", { name: "Plan", selected: true });
    await new Promise((r) => setTimeout(r, 20));
    await emit("browser-pane", { open: true });
    expect(await screen.findByRole("tab", { name: "Browser", selected: true })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Plan", selected: false })).toBeTruthy();
  });
});
