// @vitest-environment jsdom
// Replies streaming into the chat view (task 3.4b): the Stop button, and replies that didn't finish.
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const HEAD = `---
type: Chat
title: "Stream"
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

const PROVIDER = { id: "p1", label: "OpenAI", preset: "openai", defaultModel: "gpt-4.1" };
const sse = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;

describe("streaming in the chat view", () => {
  let fs: FakeFs;
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  /** A fake backend whose provider_request the test drives by hand. */
  function withProvider() {
    let send: ((e: HttpEvent) => void) | null = null;
    let finish = () => {};
    const cancelled: string[] = [];
    const ended: string[] = [];
    fs = fakeFs(undefined, {
      settings: { providers: [PROVIDER] },
      extra: (cmd, args) => {
        if (cmd === "provider_request") {
          const channel = args.onEvent as { onmessage: (e: HttpEvent) => void };
          send = (e) => channel.onmessage(e);
          return new Promise<void>((r) => (finish = r));
        }
        if (cmd === "list_processes") return [];
        if (cmd === "end_chat_processes") {
          ended.push(args.chatKey as string);
          return null;
        }
        if (cmd === "provider_cancel") {
          cancelled.push(args.requestId as string);
          send?.({ type: "cancelled" });
          finish();
          return null;
        }
        throw new Error(`unexpected ${cmd}`);
      },
    });
    fs.files.set("lib-1/stream.md", HEAD);
    return {
      cancelled,
      ended,
      emit: async (e: HttpEvent) => {
        await waitFor(() => expect(send).not.toBeNull());
        send!(e);
      },
      finish: () => finish(),
    };
  }

  it("streams the reply into the view and saves it as complete", async () => {
    const backend = withProvider();
    render(ChatView, { chatId: "lib-1/stream.md" });
    const log = await screen.findByRole("log");
    await waitFor(() => expect(log.textContent).toContain("Hello"));
    await userEvent.type(screen.getByLabelText("Message"), "How are you?{Enter}");
    await backend.emit({
      type: "head",
      status: 200,
      headers: [["content-type", "text/event-stream"]],
    });
    await backend.emit({ type: "chunk", data: sse("Fine, ") });
    await waitFor(() => expect(log.textContent).toContain("Fine,"));
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    await backend.emit({ type: "chunk", data: sse("thanks.") + "data: [DONE]\n\n" });
    await backend.emit({ type: "end" });
    backend.finish();
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());
    expect(log.textContent).toContain("Fine, thanks.");
    const reply = parseChat(fs.files.get("lib-1/stream.md")!).chat.body.messages.at(-1)!;
    expect(reply).toMatchObject({
      role: "assistant",
      text: "Fine, thanks.",
      meta: { status: "complete" },
    });
  });

  it("stops the reply, keeping what arrived", async () => {
    const backend = withProvider();
    render(ChatView, { chatId: "lib-1/stream.md" });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    await userEvent.type(screen.getByLabelText("Message"), "Tell me a story{Enter}");
    await backend.emit({ type: "head", status: 200, headers: [] });
    await backend.emit({ type: "chunk", data: sse("Once upon") });
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.getByText("Stopped")).toBeTruthy());
    expect(backend.cancelled).toHaveLength(1);
    // Stopping the reply also ends what it started in the background.
    expect(backend.ended).toContain("lib-1/stream.md");
    const reply = parseChat(fs.files.get("lib-1/stream.md")!).chat.body.messages.at(-1)!;
    expect(reply).toMatchObject({ text: "Once upon", meta: { status: "cancelled" } });
  });

  it("ends the chat's background commands when the chat is closed", async () => {
    const backend = withProvider();
    const view = render(ChatView, { chatId: "lib-1/stream.md" });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    expect(backend.ended).toEqual([]);
    view.unmount();
    await waitFor(() => expect(backend.ended).toContain("lib-1/stream.md"));
  });

  it("shows a reply left streaming by a crash as interrupted", async () => {
    withProvider();
    fs.files.set(
      "lib-1/stream.md",
      HEAD +
        '\n## Assistant\n\n<!-- chat:msg {"id":"m_00000002","status":"streaming"} -->\nHalf a rep\n',
    );
    render(ChatView, { chatId: "lib-1/stream.md" });
    await waitFor(() => expect(screen.getByText("Interrupted")).toBeTruthy());
    expect(screen.getByRole("log").textContent).toContain("Half a rep");
  });

  it("asks for a provider when none is set up", async () => {
    fs = fakeFs();
    fs.files.set("lib-1/stream.md", HEAD);
    render(ChatView, { chatId: "lib-1/stream.md" });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    await userEvent.type(screen.getByLabelText("Message"), "Anyone?{Enter}");
    await waitFor(() => expect(screen.getByText(/Add a provider/)).toBeTruthy());
    expect(screen.getByRole("link", { name: "Open Models" }).getAttribute("href")).toBe(
      "#/settings/providers",
    );
  });
});
