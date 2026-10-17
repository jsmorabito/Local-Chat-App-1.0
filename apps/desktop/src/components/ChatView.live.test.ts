// @vitest-environment jsdom
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Live"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: ""
provider: ""
tags:
  - llm-chats
chat-format: 1
id: "11111111-2222-4333-8444-555555555555"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_00000001","time":"2026-10-16T09:00:00.000Z"} -->
Hello
`;

describe("live reload", () => {
  let fs: FakeFs;
  beforeEach(() => {
    fs = fakeFs();
    fs.files.set("lib-1/live.md", CHAT);
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("shows changes made outside the app", async () => {
    render(ChatView, { chatId: "lib-1/live.md" });
    const log = await screen.findByRole("log");
    await waitFor(() => expect(log.textContent).toContain("Hello"));
    await fs.listening("chat-file-changed");
    fs.files.set("lib-1/live.md", CHAT + "\n## Assistant\n\nReply from the plugin\n");
    await emit("chat-file-changed", { libraryId: "lib-1", path: "live.md", kind: "changed" });
    await waitFor(() => expect(log.textContent).toContain("Reply from the plugin"));
    expect(screen.getByText(/Updated with changes made outside/)).toBeTruthy();
  });

  it("ignores changes to other files and its own writes", async () => {
    render(ChatView, { chatId: "lib-1/live.md" });
    const log = await screen.findByRole("log");
    await waitFor(() => expect(log.textContent).toContain("Hello"));
    await fs.listening("chat-file-changed");
    await emit("chat-file-changed", { libraryId: "lib-1", path: "other.md", kind: "changed" });
    await emit("chat-file-changed", { libraryId: "lib-1", path: "live.md", kind: "changed" });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/Updated with changes/)).toBeNull();
  });

  it("says so when the file is removed outside the app", async () => {
    render(ChatView, { chatId: "lib-1/live.md" });
    const log = await screen.findByRole("log");
    await waitFor(() => expect(log.textContent).toContain("Hello"));
    await fs.listening("chat-file-changed");
    await emit("chat-file-changed", { libraryId: "lib-1", path: "live.md", kind: "removed" });
    expect(await screen.findByText(/moved or deleted outside Local Chat/)).toBeTruthy();
  });
});
