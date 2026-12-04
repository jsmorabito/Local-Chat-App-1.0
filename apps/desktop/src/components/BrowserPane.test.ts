// @vitest-environment jsdom
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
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
    mockIPC(
      (cmd) => {
        calls.push(cmd);
        return null;
      },
      { shouldMockEvents: true },
    );
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    vi.unstubAllGlobals();
  });

  it("is not on screen until the assistant opens a page, then reports where its box is", async () => {
    const onopen = vi.fn();
    render(BrowserPane, { onopen });
    expect(screen.queryByLabelText("Browser")).toBeNull();
    await waitFor(() => expect(true).toBe(true));
    await emit("browser-pane", { open: true });
    expect(await screen.findByLabelText("Browser")).toBeTruthy();
    expect(onopen).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(calls).toContain("browser_pane_bounds"));
  });

  it("hides the browser when you close the pane", async () => {
    const onopen = vi.fn();
    render(BrowserPane, { onopen });
    await emit("browser-pane", { open: true });
    await userEvent.click(await screen.findByRole("button", { name: "Close the browser" }));
    expect(screen.queryByLabelText("Browser")).toBeNull();
    expect(onopen).toHaveBeenLastCalledWith(false);
    expect(calls).toContain("browser_pane_hide");
  });

  it("hides the browser when the screen it lives on goes away", async () => {
    const { unmount } = render(BrowserPane);
    unmount();
    expect(calls).toContain("browser_pane_hide");
  });

  it("reports the width you drag the edge to, keeping room for the chat", async () => {
    const onresize = vi.fn();
    Object.defineProperty(window, "innerWidth", { value: 1000, configurable: true });
    const { container } = render(BrowserPane, { onresize });
    await emit("browser-pane", { open: true });
    await screen.findByLabelText("Browser");
    const grip = container.querySelector(".grip") as HTMLElement;
    grip.setPointerCapture = () => {};
    grip.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    grip.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 500 }));
    expect(onresize).toHaveBeenLastCalledWith(500);
    grip.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 100 }));
    expect(onresize).toHaveBeenLastCalledWith(640);
    grip.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 900 }));
    expect(onresize).toHaveBeenLastCalledWith(320);
  });
});
