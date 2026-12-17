// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BrowserPane from "./BrowserPane.svelte";

describe("BrowserPane", () => {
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
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    vi.unstubAllGlobals();
  });

  it("reports where its box is while its tab is shown", async () => {
    render(BrowserPane, { active: true });
    expect(screen.getByText(/Nothing is open yet/)).toBeTruthy();
    await waitFor(() => expect(calls).toContain("browser_pane_bounds"));
  });

  it("keeps the browser hidden while another tab is shown", async () => {
    render(BrowserPane, { active: false });
    await waitFor(() => expect(calls).toContain("browser_pane_hide"));
    expect(calls).not.toContain("browser_pane_bounds");
  });

  it("hides the browser when the panel goes away", async () => {
    const { unmount } = render(BrowserPane, { active: true });
    calls.length = 0;
    unmount();
    expect(calls).toContain("browser_pane_hide");
  });
});
