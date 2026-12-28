// @vitest-environment jsdom
// The Dashboard, Channels and scheduled tasks switches in Settings › General › Experimental: both start off, and
// turning one on shows it in the sidebar.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { EXPERIMENTS_CHANGED, NO_EXPERIMENTS, type Experimental } from "../lib/backend";
import Dashboard from "../routes/Dashboard.svelte";
import { resetCodeChats } from "../lib/codeChats.svelte";
import { fakeFs } from "../test-support/fake-fs";
import Sidebar from "./Sidebar.svelte";

const libs = [{ id: "lib-1", label: "App Chats", path: "/x/App" }];
const setup = (experimental?: Partial<Experimental>) =>
  fakeFs(libs, {
    ...(experimental ? { settings: { experimental: { ...NO_EXPERIMENTS, ...experimental } } } : {}),
    extra: (cmd) => {
      if (cmd === "list_projects") return { projects: [], problems: [] };
      if (cmd === "code_chats_list") return [];
      return cmd === "code_chats_status" ? {} : null;
    },
  });
const renderSidebar = () => render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });

describe("the Dashboard and Channels switches", () => {
  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
    resetCodeChats();
  });

  it("hides both until they are turned on", async () => {
    setup();
    renderSidebar();
    await screen.findByRole("link", { name: "Projects" });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Schedules" })).toBeNull();
    expect(screen.queryByRole("link", { name: "New code chat" })).toBeNull();
    expect(screen.queryByText("Channels")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add channel" })).toBeNull();
    // Chats stay.
    expect(screen.getByText("Chats")).toBeTruthy();
  });

  it("shows the Dashboard link and the Channels section when they are on", async () => {
    setup({ dashboard: true, channels: true, schedules: true, codeChats: true });
    renderSidebar();
    expect(await screen.findByRole("link", { name: "Dashboard" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Schedules" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "New code chat" })).toBeTruthy();
    expect(screen.getByText("Channels")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add channel" })).toBeTruthy();
  });

  it("follows a switch changed in Settings without a reload", async () => {
    setup({ dashboard: true });
    renderSidebar();
    await screen.findByRole("link", { name: "Dashboard" });
    expect(screen.queryByText("Channels")).toBeNull();
    // Settings saves, then tells the sidebar; the fake backend serves the new value.
    setup({ dashboard: true, channels: true });
    window.dispatchEvent(new Event(EXPERIMENTS_CHANGED));
    expect(await screen.findByText("Channels")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Dashboard" })).toBeTruthy();
  });

  it("tells you when the Dashboard page is off", async () => {
    setup();
    render(Dashboard, {});
    expect(await screen.findByText(/The Dashboard is turned off/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Experimental/ }).getAttribute("href")).toContain(
      "settings",
    );
  });
});
