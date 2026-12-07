// @vitest-environment jsdom
// An empty channel greets you and offers to suggest tasks, with Yes, No and Not now.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const PROVIDER = { id: "p1", label: "Test", preset: "openai", defaultModel: "gpt-4.1" };
const KEY = "lib-1/research.md";
const CHANNEL = `---
type: Chat
title: "research"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: "gpt-4.1"
provider: "p1"
tags:
  - llm-chats
  - channel
chat-format: 1
id: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07"
---
`;

describe("an empty channel", () => {
  let fs: FakeFs;
  beforeEach(() => {
    localStorage.clear();
    fs = fakeFs(undefined, { settings: { providers: [PROVIDER] as never } });
    fs.files.set(KEY, CHANNEL);
  });
  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
  });

  const greeting = () => screen.queryByText(/Want me to suggest tasks I can do here\?/);

  it("greets you with an offer to suggest tasks", async () => {
    render(ChatView, { chatId: KEY });
    expect(await screen.findByText(/Want me to suggest tasks I can do here\?/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Yes" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "No" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message" }).getAttribute("placeholder")).toBe(
      "Message #research",
    );
    // The assistant's orb sits in the header, standing while nothing is being written.
    expect(screen.getByRole("img", { name: "Idle" })).toBeTruthy();
  });

  it("asks for suggestions when you say yes", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: KEY });
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    await waitFor(() =>
      expect(fs.files.get(KEY)).toContain("Suggest a few tasks you can do for me in this channel."),
    );
  });

  it("hides for good with No, and only for now with Not now", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: KEY });
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    expect(greeting()).toBeNull();
    cleanup();

    render(ChatView, { chatId: KEY });
    await user.click(await screen.findByRole("button", { name: "No" }));
    expect(greeting()).toBeNull();
    cleanup();

    render(ChatView, { chatId: KEY });
    await screen.findByRole("textbox", { name: "Message" });
    await new Promise((r) => setTimeout(r, 20));
    expect(greeting()).toBeNull();
  });

  it("remembers No after the channel is renamed", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: KEY });
    await user.click(await screen.findByRole("button", { name: "No" }));
    cleanup();
    // The same channel (same id) at a new path.
    fs.files.set("lib-1/research-notes.md", CHANNEL);
    render(ChatView, { chatId: "lib-1/research-notes.md" });
    await screen.findByRole("textbox", { name: "Message" });
    await new Promise((r) => setTimeout(r, 20));
    expect(greeting()).toBeNull();
  });

  it("limits the channel to the folders you choose", async () => {
    fs = fakeFs(
      [
        { id: "lib-1", label: "Chats", path: "/x/Chats", role: "chats" },
        { id: "v1", label: "Work", path: "/x/Work", role: "vault" },
      ],
      { settings: { providers: [PROVIDER] as never } },
    );
    fs.files.set(KEY, CHANNEL);
    const user = userEvent.setup();
    render(ChatView, { chatId: KEY });
    await user.click(await screen.findByRole("button", { name: "Chat actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Folders…" }));
    await user.click(screen.getByRole("radio", { name: "Only these" }));
    await user.click(screen.getByRole("checkbox", { name: /Work/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fs.files.get(KEY)).toContain('folders:\n  - "v1"\n'));
    expect(fs.files.get(KEY)).not.toContain('"lib-1"');

    // Back to every folder: the list goes.
    await user.click(screen.getByRole("button", { name: "Chat actions" }));
    await user.click(screen.getByRole("menuitem", { name: /Folders…/ }));
    await user.click(screen.getByRole("radio", { name: "Every folder" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fs.files.get(KEY)).not.toContain("folders:"));
  });

  it("keeps folders chosen on another Mac when you change the list", async () => {
    fs = fakeFs(
      [
        { id: "lib-1", label: "Chats", path: "/x/Chats", role: "chats" },
        { id: "v1", label: "Work", path: "/x/Work", role: "vault" },
      ],
      { settings: { providers: [PROVIDER] as never } },
    );
    fs.files.set(KEY, CHANNEL.replace(/\n---\n$/, '\nfolders:\n  - "other-mac"\n---\n'));
    const user = userEvent.setup();
    render(ChatView, { chatId: KEY });
    await user.click(await screen.findByRole("button", { name: "Chat actions" }));
    await user.click(screen.getByRole("menuitem", { name: /Folders…/ }));
    expect(screen.getByText(/chosen on another\s+Mac/)).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: /Work/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(fs.files.get(KEY)).toContain('folders:\n  - "v1"\n  - "other-mac"\n'),
    );
  });

  it("gives Everything, the main thread, the same start with its own welcome", async () => {
    const main = CHANNEL.replace('title: "research"', 'title: "Main"').replace(
      "  - channel\n",
      "  - quick-main\n",
    );
    fs.files.set("lib-1/main.md", main);
    render(ChatView, { chatId: "lib-1/main.md" });
    expect(await screen.findByText(/This is Everything, our main thread/)).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message" }).getAttribute("placeholder")).toBe(
      "Message Everything",
    );
    expect(screen.getByRole("img", { name: "Idle" })).toBeTruthy();
  });

  describe("the experimental suggestion card in Everything", () => {
    const MAIN = CHANNEL.replace('title: "research"', 'title: "Main"').replace(
      "  - channel\n",
      "  - quick-main\n",
    );
    const linear = {
      connection: "linear",
      tool: "list_issues",
      granted: true,
      available: true,
    };
    const issues = {
      issues: [
        {
          identifier: "DG-1",
          title: "Review relation mockups",
          dueDate: "2026-11-24",
          status: "In Review",
          statusType: "started",
        },
      ],
    };
    const setup = (on: boolean) => {
      fs = fakeFs(undefined, {
        settings: {
          providers: [PROVIDER] as never,
          experimental: { suggestionCard: on },
        } as never,
        extra: (cmd: string) => {
          if (cmd === "floating_sources") return [linear];
          if (cmd === "floating_tool_call") return { status: "ok", result: JSON.stringify(issues) };
          throw new Error(`unexpected ${cmd}`);
        },
      });
      fs.files.set("lib-1/main.md", MAIN);
    };

    it("shows nothing unless the setting is on", async () => {
      setup(false);
      render(ChatView, { chatId: "lib-1/main.md" });
      await screen.findByText(/This is Everything, our main thread/);
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByRole("region", { name: "Suggestion" })).toBeNull();
    });

    it("shows a card that Hide dismisses and Start sends", async () => {
      setup(true);
      const user = userEvent.setup();
      render(ChatView, { chatId: "lib-1/main.md" });
      expect(await screen.findByRole("region", { name: "Suggestion" })).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Hide" }));
      expect(screen.queryByRole("region", { name: "Suggestion" })).toBeNull();
    });
  });
});
