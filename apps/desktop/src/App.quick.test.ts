// @vitest-environment jsdom
// A small window (the floating chat, the quick action window) stays on its own page: a request
// for the main window to open a chat isn't for it, and a link that would take it elsewhere opens
// in the main window instead.
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs, type FakeFs } from "./test-support/fake-fs";
import App from "./App.svelte";

describe("a small window's page", () => {
  let fs: FakeFs;
  let opened: unknown[];
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    window.location.hash = "#/quick";
    opened = [];
    fs = fakeFs(undefined, {
      extra: (cmd, args) => {
        if (cmd === "open_in_main_window") opened.push(args.chatKey);
        if (cmd === "open_route_in_main_window") opened.push(args.route);
        return null;
      },
    });
  });
  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
    vi.unstubAllGlobals();
    window.location.hash = "";
  });

  it("leaves the main window's open-chat request to the main window", async () => {
    render(App);
    expect(await screen.findByRole("button", { name: "Choose a chat" })).toBeTruthy();
    await emit("open-chat", "lib-1/chats/trip.md");
    await new Promise((r) => setTimeout(r, 30));
    expect(window.location.hash).toBe("#/quick");
    expect(screen.getByRole("button", { name: "Choose a chat" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Chats" })).toBeNull();
  });

  it("opens a link to another page in the main window and stays put", async () => {
    render(App);
    expect(await screen.findByRole("button", { name: "Choose a chat" })).toBeTruthy();
    window.location.hash = "#/chat/lib-1%2Fchats%2Ftrip.md";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => expect(opened).toEqual(["lib-1/chats/trip.md"]));
    expect(window.location.hash).toBe("#/quick");
    expect(screen.getByRole("button", { name: "Choose a chat" })).toBeTruthy();
    void fs;
  });

  it("sends a settings link to that page in the main window", async () => {
    render(App);
    expect(await screen.findByRole("button", { name: "Choose a chat" })).toBeTruthy();
    window.location.hash = "#/settings/providers";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => expect(opened).toEqual(["#/settings/providers"]));
    expect(window.location.hash).toBe("#/quick");
  });
});
