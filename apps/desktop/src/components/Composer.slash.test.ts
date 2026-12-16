// @vitest-environment jsdom
// The slash menu in the message box.
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SlashCommand } from "../lib/slashCommands";
import Composer from "./Composer.svelte";

afterEach(cleanup);

function setup(extra: Partial<SlashCommand>[] = []) {
  const ran = vi.fn();
  const onSend = vi.fn();
  const commands: SlashCommand[] = [
    { name: "remember", description: "Keep something", insert: "Remember that " },
    { name: "prompt", description: "Edit the prompt", run: ran },
    ...extra.map((e) => ({ name: "x", description: "", ...e })),
  ];
  render(Composer, { onSend, commands });
  const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
  return { box, ran, onSend, user: userEvent.setup() };
}

describe("slash menu", () => {
  it("opens on a slash, narrows as you type, and closes when nothing matches", async () => {
    const { box, user } = setup();
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.type(box, "/");
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(box.getAttribute("role")).toBe("combobox");
    await user.type(box, "pro");
    expect(screen.getAllByRole("option").map((o) => o.textContent?.trim())).toEqual([
      "/prompt Edit the prompt",
    ]);
    await user.type(box, "zzz");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box.getAttribute("role")).toBeNull();
  });

  it("does not open in the middle of a message", async () => {
    const { box, user } = setup();
    await user.type(box, "see a/b and /remember");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("moves with the arrow keys and puts a command's words in the box on Enter", async () => {
    const { box, user, onSend } = setup();
    await user.type(box, "/");
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("option")[1]?.getAttribute("aria-selected")).toBe("true");
    expect(box.getAttribute("aria-activedescendant")).toMatch(/-1$/);
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{Enter}");
    // The command stays in the box, for you to add words to.
    expect(box.value).toBe("/remember ");
    expect(screen.queryByRole("listbox")).toBeNull();
    // Enter picked; it did not send.
    expect(onSend).not.toHaveBeenCalled();
  });

  it("runs an action command and clears the box", async () => {
    const { box, user, ran, onSend } = setup();
    await user.type(box, "/pro{Enter}");
    expect(ran).toHaveBeenCalledOnce();
    expect(box.value).toBe("");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("leaves Tab to move focus and does not pick", async () => {
    const { box, user, ran } = setup();
    await user.type(box, "/pro{Tab}");
    expect(ran).not.toHaveBeenCalled();
    expect(box.value).toBe("/pro");
  });

  it("picks with a click", async () => {
    const { box, user } = setup();
    await user.type(box, "/");
    await user.pointer({ keys: "[MouseLeft]", target: screen.getAllByRole("option")[0]! });
    expect(box.value).toBe("/remember ");
  });

  it("closes on Escape without closing the window behind, and reopens when you type", async () => {
    const { box, user } = setup();
    const outer = vi.fn();
    const watch = (e: KeyboardEvent) => e.key === "Escape" && outer();
    await user.type(box, "/");
    window.addEventListener("keydown", watch);
    await user.keyboard("{Escape}");
    window.removeEventListener("keydown", watch);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    await user.type(box, "em");
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("sends a message that only looks like a command when no command matches", async () => {
    const { box, user, onSend } = setup();
    await user.type(box, "/etc{Enter}");
    expect(onSend).toHaveBeenCalledWith("/etc");
  });

  it("has no menu without commands", async () => {
    const onSend = vi.fn();
    render(Composer, { onSend });
    const box = screen.getByLabelText("Message");
    await userEvent.setup().type(box, "/");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("draws a typed command in the accent colour, and nothing else", async () => {
    const { box, user } = setup();
    const cmd = () => document.querySelector(".mirror .cmd")?.textContent ?? null;
    await user.type(box, "/");
    expect(cmd()).toBe("/");
    await user.type(box, "rem");
    expect(cmd()).toBe("/rem");
    expect(box.classList.contains("has-cmd")).toBe(true);
    // The copy behind the box holds the whole text, so wrapping matches.
    expect(document.querySelector(".mirror")?.textContent).toContain("/rem");
    await user.type(box, "zzz");
    expect(cmd()).toBeNull();
    expect(box.classList.contains("has-cmd")).toBe(false);
    await user.clear(box);
    await user.type(box, "/prompt and then some");
    expect(cmd()).toBe("/prompt");
    expect(document.querySelector(".mirror")?.textContent).toContain("and then some");
    await user.clear(box);
    await user.type(box, "/etc/hosts");
    expect(cmd()).toBeNull();
  });

  it("keeps the picked command in accent colour and sends it as the command's words", async () => {
    const { box, user, onSend } = setup();
    await user.type(box, "/rem{Enter}");
    expect(document.querySelector(".mirror .cmd")?.textContent).toBe("/remember");
    // Nothing to send yet.
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    await user.type(box, "I like tea{Enter}");
    expect(onSend).toHaveBeenCalledWith("Remember that I like tea");
    expect(box.value).toBe("");
  });

  it("keeps what you typed when sending fails", async () => {
    const onSend = vi.fn(() => false);
    render(Composer, {
      onSend,
      commands: [{ name: "remember", description: "", insert: "Remember that " }],
    });
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    await userEvent.setup().type(box, "/remember tea{Enter}");
    expect(onSend).toHaveBeenCalledWith("Remember that tea");
    // The box keeps the command as typed, not the expanded text.
    expect(box.value).toBe("/remember tea");
  });
});
