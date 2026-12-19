// @vitest-environment jsdom
// The help menu in the sidebar's corner: Settings, the keyboard shortcuts list and the app's
// version, opened from a Platonic solid; ⌘, and ⌘/ reach the first two from anywhere.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import pkg from "../../package.json";
import { modKey } from "../lib/shortcuts";
import HelpMenu from "./HelpMenu.svelte";

describe("help menu", () => {
  beforeEach(() => (window.location.hash = ""));
  afterEach(() => cleanup());

  // jsdom isn't a Mac, so the shortcuts are held with Ctrl.
  const press = (key: string) => fireEvent.keyDown(window, { key, ctrlKey: true });

  it("opens from the corner button with Settings, shortcuts and the version", async () => {
    const user = userEvent.setup();
    render(HelpMenu);
    expect(screen.queryByRole("menu")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Help and settings" }));
    const menu = screen.getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual([
      "Open floating window",
      `Settings ${modKey()} ,`,
      `Keyboard shortcuts ${modKey()} /`,
      "Docs",
      "Changelog",
      "Check for updates…",
    ]);
    expect(within(menu).getByText(`Interfacer ${pkg.version}`)).toBeTruthy();

    await user.click(within(menu).getByRole("menuitem", { name: /Settings/ }));
    expect(window.location.hash).toBe("#/settings");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens the docs from the menu", async () => {
    const user = userEvent.setup();
    render(HelpMenu);
    await user.click(screen.getByRole("button", { name: "Help and settings" }));
    await user.click(screen.getByRole("menuitem", { name: "Docs" }));
    expect(window.location.hash).toBe("#/docs");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens the floating window and closes the menu", async () => {
    const calls: string[] = [];
    mockIPC((cmd) => {
      calls.push(cmd);
      return null;
    });
    const user = userEvent.setup();
    render(HelpMenu);
    await user.click(screen.getByRole("button", { name: "Help and settings" }));
    await user.click(screen.getByRole("menuitem", { name: "Open floating window" }));
    await waitFor(() => expect(calls).toContain("quick_show"));
    expect(screen.queryByRole("menu")).toBeNull();
    clearMocks();
  });

  it("shows the changelog in a dialog, newest version first", async () => {
    const user = userEvent.setup();
    render(HelpMenu);
    await user.click(screen.getByRole("button", { name: "Help and settings" }));
    await user.click(screen.getByRole("menuitem", { name: "Changelog" }));
    const dialog = await screen.findByRole("dialog", { name: "Changelog" });
    const versions = within(dialog)
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent)
      // The first is the dialog's own title.
      .slice(1);
    // Newest first: unreleased changes, or else this version's entry.
    expect(versions[0] === "Unreleased" || versions[0]?.startsWith(`${pkg.version} —`)).toBe(true);
    expect(versions).toContain("0.1.0 — 2026-11-23");
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("only sometimes turns the icon rainbow when it lights up (an easter egg)", async () => {
    const user = userEvent.setup();
    const button = () => screen.getByRole("button", { name: "Help and settings" });
    const { unmount } = render(HelpMenu, { rainbowChance: 0 });
    await user.hover(button());
    expect(button().classList.contains("rainbow")).toBe(false);
    unmount();

    render(HelpMenu, { rainbowChance: 1 });
    await user.hover(button());
    expect(button().classList.contains("rainbow")).toBe(true);
    // Going dark ends it.
    await user.unhover(button());
    expect(button().classList.contains("rainbow")).toBe(false);
  });

  it("closes on Escape and on a click elsewhere", async () => {
    const user = userEvent.setup();
    render(HelpMenu);
    const button = screen.getByRole("button", { name: "Help and settings" });
    await user.click(button);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    await user.click(button);
    await user.click(document.body);
    expect(screen.queryByRole("menu")).toBeNull();

    // A press on something that stops its own events still closes it.
    const stubborn = document.body.appendChild(document.createElement("div"));
    stubborn.addEventListener("pointerdown", (e) => e.stopPropagation());
    await user.click(button);
    await fireEvent.pointerDown(stubborn);
    expect(screen.queryByRole("menu")).toBeNull();
    stubborn.remove();

    // So does clicking outside the app's window.
    await user.click(button);
    await fireEvent.blur(window);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("goes to Settings with ⌘, and lists the shortcuts with ⌘/", async () => {
    render(HelpMenu);
    await press(",");
    expect(window.location.hash).toBe("#/settings");

    await press("/");
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(dialog).getByText("Accept edits")).toBeTruthy();
    // Dictation is off by default, so its keys aren't listed.
    expect(within(dialog).queryByText("Dictation")).toBeNull();
    await userEvent.setup().keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
