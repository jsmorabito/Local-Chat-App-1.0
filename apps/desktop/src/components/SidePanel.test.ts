// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { artifactUrl } from "../lib/backend";
import {
  BROWSER_KEY,
  closeBrowserTab,
  closeInspectionTab,
  openInspectionTab,
  updateInspection,
  closePanel,
  closeTab,
  openBrowserTab,
  openTab,
  setRelated,
  showHome,
  sidePanel,
} from "../lib/sidePanel.svelte";
import SidePanel from "./SidePanel.svelte";

const plan = { libraryId: "lib-1", path: "Artifacts/plan.html", title: "Plan" };

let calls: string[] = [];

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  mockIPC((cmd) => {
    calls.push(cmd);
    return null;
  });
  closeBrowserTab();
  closeInspectionTab();
  sidePanel.tabs = [];
  sidePanel.versions = {};
  setRelated(null, []);
  showHome();
});
afterEach(() => {
  cleanup();
  clearMocks();
  vi.unstubAllGlobals();
  closePanel();
});

describe("side panel", () => {
  it("lists this chat's artifacts on the home view and opens one in a sandboxed tab", async () => {
    setRelated("lib-1/chat.md", [plan]);
    render(SidePanel, { chatKey: "lib-1/chat.md" });
    await userEvent.click(screen.getByRole("button", { name: "Plan" }));
    const frame = screen.getByTitle("Plan") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toBe(artifactUrl("lib-1", "Artifacts/plan.html"));
    expect(screen.getByText("Open full size").getAttribute("href")).toBe(
      `#/artifacts/${encodeURIComponent("lib-1/Artifacts/plan.html")}`,
    );
  });

  it("lists nothing from another chat", () => {
    setRelated("lib-1/other.md", [plan]);
    render(SidePanel, { chatKey: "lib-1/chat.md" });
    expect(screen.queryByRole("button", { name: "Plan" })).toBeNull();
    expect(screen.getByText(/show up here/)).toBeTruthy();
  });

  it("closes a tab back to home", async () => {
    openTab(plan);
    render(SidePanel, { chatKey: null });
    await userEvent.click(screen.getByRole("button", { name: "Close Plan" }));
    expect(screen.getByText("Related artifacts")).toBeTruthy();
  });

  it("opens the browser as a tab beside the artifacts, and closes it again", async () => {
    openTab(plan);
    render(SidePanel, { chatKey: null });
    expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull();
    openBrowserTab();
    expect(await screen.findByRole("tab", { name: "Browser", selected: true })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Plan", selected: false })).toBeTruthy();
    expect(screen.queryByText("Related artifacts")).toBeNull();
    expect(calls).toContain("browser_pane_bounds");
    await userEvent.click(screen.getByRole("button", { name: "Close Browser" }));
    expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull();
    expect(calls).toContain("browser_pane_hide");
    expect(screen.getByRole("tab", { name: "Plan", selected: true })).toBeTruthy();
  });

  it("opens Behind the scenes as a tab, fills it in when read, and closes it again", async () => {
    render(SidePanel, { chatKey: "lib-1/chat.md" });
    const id = openInspectionTab({
      chatKey: "lib-1/chat.md",
      breakdown: null,
      problem: null,
      fileText: "raw file",
      path: "Chats/a.md",
      target: "Claude Code",
    });
    expect(await screen.findByText("Reading…")).toBeTruthy();
    updateInspection(id, {
      breakdown: {
        parts: [{ label: "System prompt for this chat", text: "Use the vault" }],
        systemChars: 13,
        tools: [],
        toolChars: 0,
        messageCount: 1,
        messageChars: 2,
        totalChars: 15,
        approxTokens: 4,
      },
    });
    expect(await screen.findByText("Use the vault")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Close Behind the scenes" }));
    expect(screen.queryByRole("tab", { name: "Behind the scenes" })).toBeNull();
    expect(sidePanel.active).toBeNull();
  });

  it("ignores a slow read for an earlier opening of Behind the scenes", async () => {
    render(SidePanel, { chatKey: "lib-1/chat.md" });
    const base = {
      chatKey: "lib-1/chat.md",
      breakdown: null,
      problem: null,
      fileText: "",
      path: "Chats/a.md",
      target: "Claude Code",
    };
    const first = openInspectionTab(base);
    const second = openInspectionTab(base);
    updateInspection(first, { problem: "from the first opening" });
    expect(sidePanel.inspection?.problem).toBeNull();
    updateInspection(second, { problem: "from the second opening" });
    expect(sidePanel.inspection?.problem).toBe("from the second opening");
  });

  it("opens the browser from the home view's Browser row", async () => {
    render(SidePanel, { chatKey: null });
    await userEvent.click(screen.getByRole("button", { name: "Browser" }));
    expect(sidePanel.active).toBe(BROWSER_KEY);
    expect(screen.getByRole("tab", { name: "Browser", selected: true })).toBeTruthy();
  });

  it("hides the browser while another tab is shown", async () => {
    openBrowserTab();
    render(SidePanel, { chatKey: null });
    await screen.findByRole("tab", { name: "Browser", selected: true });
    calls.length = 0;
    openTab(plan);
    await waitFor(() => expect(calls).toContain("browser_pane_hide"));
  });
});

describe("closing tabs", () => {
  const notes = { libraryId: "lib-1", path: "Artifacts/notes.html", title: "Notes" };

  it("shows the neighbouring tab, the browser's included, and home when none is left", () => {
    openBrowserTab();
    openTab(plan);
    openTab(notes);
    closeTab("lib-1/Artifacts/notes.html");
    expect(sidePanel.active).toBe("lib-1/Artifacts/plan.html");
    closeTab("lib-1/Artifacts/plan.html");
    expect(sidePanel.active).toBe(BROWSER_KEY);
    closeBrowserTab();
    expect(sidePanel.active).toBeNull();
  });

  it("goes from a closed browser to the page next to it", () => {
    openTab(plan);
    openBrowserTab();
    closeBrowserTab();
    expect(sidePanel.active).toBe("lib-1/Artifacts/plan.html");
  });
});
