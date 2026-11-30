// @vitest-environment jsdom
// System prompts (task 4.2): the default from Settings, and a chat's own saved in its file.
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Prompted"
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

const sse = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

describe("system prompts", () => {
  let fs: FakeFs;
  /** The system message of each request sent (null when there was none). */
  let systems: (string | null)[];

  beforeEach(() => {
    systems = [];
    fs = fakeFs(undefined, {
      settings: {
        providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }],
        defaultSystemPrompt: "Default: be brief.",
      },
      extra: (cmd, args) => {
        if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
        const body = JSON.parse(args.body as string) as {
          messages: { role: string; content: string }[];
        };
        systems.push(body.messages.find((m) => m.role === "system")?.content ?? null);
        const channel = args.onEvent as { onmessage: (e: HttpEvent) => void };
        setTimeout(() => {
          channel.onmessage({ type: "head", status: 200, headers: [] });
          channel.onmessage({ type: "chunk", data: sse("OK") });
          channel.onmessage({ type: "end" });
        }, 0);
        return Promise.resolve(null);
      },
    });
    fs.files.set("lib-1/prompted.md", CHAT);
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const ready = async () => {
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    return box;
  };
  const replyDone = async (n: number) => {
    await waitFor(() => expect(systems).toHaveLength(n));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());
    await waitFor(() =>
      expect(
        parseChat(fs.files.get("lib-1/prompted.md")!).chat.body.messages.at(-1)?.meta?.status,
      ).toBe("complete"),
    );
  };
  const onDisk = () => parseChat(fs.files.get("lib-1/prompted.md")!).chat.frontmatter.fields;

  it("uses the default, then the chat's own once set, then the default again", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/prompted.md" });
    // A saved chat's system prompt is in its ⋯ menu.
    const openPrompt = async () => {
      await user.click(await screen.findByRole("button", { name: "Chat actions" }));
      await user.click(screen.getByRole("menuitem", { name: /System prompt/ }));
    };

    await user.type(await ready(), "One{Enter}");
    await replyDone(1);

    await openPrompt();
    const field = screen.getByLabelText("System prompt for this chat") as HTMLTextAreaElement;
    expect(field.placeholder).toBe("Default: be brief.");
    await user.type(field, "You are a pirate.{Enter}Answer in rhyme.");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onDisk().systemPrompt).toBe("You are a pirate.\nAnswer in rhyme."));
    expect(fs.files.get("lib-1/prompted.md")).toContain("system-prompt: |");
    await user.click(screen.getByRole("button", { name: "Chat actions" }));
    expect(screen.getByRole("menuitem", { name: /System prompt/ }).textContent).toContain("Custom");
    await user.click(screen.getByRole("button", { name: "Chat actions" }));

    await user.type(await ready(), "Two{Enter}");
    await replyDone(2);

    await openPrompt();
    await user.click(screen.getByRole("button", { name: "Use the default" }));
    await waitFor(() => expect(onDisk().systemPrompt).toBeUndefined());

    await user.type(await ready(), "Three{Enter}");
    await replyDone(3);

    expect(systems).toEqual([
      "Default: be brief.",
      "You are a pirate.\nAnswer in rhyme.",
      "Default: be brief.",
    ]);
  });

  it("closes the ⋯ menu on a press anywhere outside it, or leaving the window", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/prompted.md" });
    const more = await screen.findByRole("button", { name: "Chat actions" });
    await user.click(more);
    expect(screen.getByRole("menu")).toBeTruthy();
    // A press, not a full click: in the title bar a press starts a window drag instead.
    await fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();

    await user.click(more);
    await fireEvent.blur(window);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("writes a prompt chosen for a new chat into the file it creates", async () => {
    const user = userEvent.setup();
    render(ChatView, {});
    // A new chat has no ⋯ menu yet: the button is under the message box.
    await user.click(await screen.findByRole("button", { name: "System prompt: default" }));
    await user.type(screen.getByLabelText("System prompt for this chat"), "Be formal.");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.type(await ready(), "Hello there{Enter}");
    await waitFor(() => expect(systems).toEqual(["Be formal."]));
    const created = [...fs.files.entries()].find(([k]) => k.startsWith("lib-1/hello-there"));
    expect(parseChat(created![1]).chat.frontmatter.fields.systemPrompt).toBe("Be formal.");
  });
});
