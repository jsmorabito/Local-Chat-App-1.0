// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import AskBox from "./AskBox.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

const box = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Ask" });

describe("Home's Ask box", () => {
  it("has the keyboard, and sends what you type", async () => {
    const asked: unknown[] = [];
    mockIPC((cmd, args) => {
      if (cmd === "quick_ask") asked.push((args as { text: string }).text);
    });
    render(AskBox);
    expect(document.activeElement).toBe(box());

    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("  what is due?  {Enter}");

    await waitFor(() => expect(box().value).toBe(""));
    expect(asked).toEqual(["what is due?"]);
  });

  it("clears on the first Escape, and leaves the next one to Home", async () => {
    const left: boolean[] = [];
    const seen = (e: KeyboardEvent) => left.push(!e.defaultPrevented);
    window.addEventListener("keydown", seen);
    render(AskBox);
    await userEvent.keyboard("hello");
    left.length = 0;
    await userEvent.keyboard("{Escape}");
    expect(box().value).toBe("");
    await userEvent.keyboard("{Escape}");
    window.removeEventListener("keydown", seen);
    expect(left).toEqual([false, true]);
  });

  it("keeps your words when it can't send them", async () => {
    mockIPC(() => {
      throw new Error("no window");
    });
    render(AskBox);
    await userEvent.keyboard("hello{Enter}");
    expect((await screen.findByRole("alert")).textContent).toContain("no window");
    expect(box().value).toBe("hello");
  });
});
