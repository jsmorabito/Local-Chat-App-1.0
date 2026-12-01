// @vitest-environment jsdom
// The Latest button: it shows while you've scrolled up from the newest text, and takes you back.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Saturn V stages"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: "gpt-4.1"
provider: "openai"
chat-format: 1
id: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07"
---

## User

<!-- chat:msg {"id":"m_a1b2c3d4","time":"2026-10-16T09:00:00.000Z"} -->
How many stages?

## Assistant

<!-- chat:msg {"id":"m_e5f6g7h8","time":"2026-10-16T09:00:04.000Z"} -->
Three.
`;

describe("Latest button", () => {
  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
  });

  it("shows once you scroll up and scrolls back to the newest text", async () => {
    const fs = fakeFs();
    fs.files.set("lib-1/saturn.md", CHAT);
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/saturn.md" });
    await screen.findByText("Three.");
    expect(screen.queryByRole("button", { name: "Latest" })).toBeNull();

    // jsdom has no layout: give the list a tall content and scroll it up.
    const list = screen.getByRole("log");
    Object.defineProperty(list, "clientHeight", { value: 100 });
    Object.defineProperty(list, "scrollHeight", { value: 1000 });
    const scrollTo = vi.fn();
    list.scrollTo = scrollTo as typeof list.scrollTo;
    list.scrollTop = 0;
    list.dispatchEvent(new Event("scroll"));

    await user.click(await screen.findByRole("button", { name: "Latest" }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: "smooth" });

    // Back at the bottom, it goes away.
    list.scrollTop = 900;
    list.dispatchEvent(new Event("scroll"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Latest" })).toBeNull());
  });
});
