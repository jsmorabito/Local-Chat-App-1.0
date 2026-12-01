// @vitest-environment jsdom
// The recent chats under a new chat's message box: newest first, links to each, the age on the
// right, and chats waiting on you first.
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hold, resetHeld } from "../lib/heldResults";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import RecentChats from "./RecentChats.svelte";

const chat = (title: string, id: string, updated: string) => `---
type: Chat
title: "${title}"
created: "${updated}"
updated: "${updated}"
tags:
  - llm-chats
chat-format: 1
id: "${id}"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_a1b2c3d4","time":"${updated}"} -->
Hello
`;

describe("recent chats", () => {
  let fs: FakeFs;
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

  beforeEach(() => {
    fs = fakeFs([{ id: "lib-1", label: "App Chats", path: "/x/App" }]);
    fs.files.set("lib-1/old.md", chat("Old one", "id-old", daysAgo(15)));
    fs.files.set("lib-1/new.md", chat("New one", "id-new", daysAgo(2)));
  });
  afterEach(async () => {
    cleanup();
    resetHeld();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
  });

  const titles = (nav: HTMLElement) =>
    within(nav)
      .getAllByRole("link")
      .map((a) => a.textContent?.replace(/\s+/g, " ").trim());

  it("lists chats newest first, with how long ago and a link to each", async () => {
    render(RecentChats);
    const nav = await screen.findByRole("navigation", { name: "Recent chats" });
    expect(titles(nav)).toEqual(["New one 2d", "Old one 2w"]);
    expect(
      within(nav)
        .getByRole("link", { name: /Old one/ })
        .getAttribute("href"),
    ).toBe(`#/chat/${encodeURIComponent("lib-1/old.md")}`);
  });

  it("puts a chat that is waiting on you first", async () => {
    render(RecentChats);
    const nav = await screen.findByRole("navigation", { name: "Recent chats" });
    void hold({ chatKey: "lib-1/old.md", tool: "read", reason: "x", signals: [], result: "r" });
    await waitFor(() => expect(titles(nav)).toEqual(["Old one Waiting", "New one 2d"]));
  });

  it("picks up a chat renamed outside the app", async () => {
    render(RecentChats);
    const nav = await screen.findByRole("navigation", { name: "Recent chats" });
    fs.files.set("lib-1/new.md", chat("Renamed in Obsidian", "id-new", daysAgo(2)));
    await fs.listening("chat-file-changed");
    await emit("chat-file-changed", { libraryId: "lib-1", path: "new.md", kind: "changed" });
    await waitFor(() => expect(titles(nav)).toContain("Renamed in Obsidian 2d"));
  });

  it("shows nothing when there are no chats", async () => {
    fs.files.clear();
    render(RecentChats);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("navigation", { name: "Recent chats" })).toBeNull();
  });
});
