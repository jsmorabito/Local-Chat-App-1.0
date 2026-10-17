// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import Markdown from "./Markdown.svelte";

describe("markdown component", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  it("copies a code block's text", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    render(Markdown, { text: "```js\nconsole.log(1)\n```" });
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(write).toHaveBeenCalledWith("console.log(1)\n");
    await waitFor(() => expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy());
  });

  it("opens web links through Rust instead of navigating the window", async () => {
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      return null;
    });
    const before = location.href;
    render(Markdown, { text: "[docs](https://example.com/docs)" });
    await userEvent.click(screen.getByRole("link", { name: "docs" }));
    expect(calls).toEqual([{ cmd: "open_link", args: { url: "https://example.com/docs" } }]);
    expect(location.href).toBe(before);
  });
});
