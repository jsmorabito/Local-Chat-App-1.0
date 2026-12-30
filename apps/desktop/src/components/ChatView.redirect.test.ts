// @vitest-environment jsdom
// A message sent while a reply is running: Enter redirects the reply, Ctrl+Enter waits for it,
// and Stop gives the message back.
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HttpEvent } from "../lib/rustFetch";
import { REDIRECT_CHECK_MS } from "../lib/streamReply";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { getDraft } from "../lib/drafts";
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

describe("sending while a reply runs", () => {
  let fs: FakeFs;
  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  /** A fake backend whose provider_request the test drives by hand. */
  function withProvider() {
    let send: ((e: HttpEvent) => void) | null = null;
    let finish = () => {};
    const cancelled: string[] = [];
    const ended: string[] = [];
    let requests = 0;
    fs = fakeFs(undefined, {
      settings: { providers: [PROVIDER] },
      extra: (cmd, args) => {
        if (cmd === "provider_request") {
          const channel = args.onEvent as { onmessage: (e: HttpEvent) => void };
          send = (e) => channel.onmessage(e);
          requests += 1;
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
      requests: () => requests,
    };
  }

  /**
   * Hold the reply's timed check for a new message, so it can't end the reply before the test has
   * looked at the waiting line. Returns a function that runs the check. Call before sending.
   */
  function holdRedirectCheck() {
    const real = globalThis.setInterval;
    const held: TimerHandler[] = [];
    vi.spyOn(globalThis, "setInterval").mockImplementation(((
      run: TimerHandler,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms !== REDIRECT_CHECK_MS) return real(run, ms, ...args);
      held.push(run);
      return 0;
    }) as typeof setInterval);
    return () => {
      expect(held).toHaveLength(1);
      (held[0] as () => void)();
    };
  }

  const lines = () =>
    parseChat(fs.files.get("lib-1/stream.md")!).chat.body.messages.map((m) => [m.role, m.text]);

  it("Enter wraps the reply up and sends the new message next", async () => {
    const backend = withProvider();
    const checkForNewMessage = holdRedirectCheck();
    render(ChatView, { chatId: "lib-1/stream.md" });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    await userEvent.type(screen.getByLabelText("Message"), "Tell me a story{Enter}");
    await backend.emit({ type: "head", status: 200, headers: [] });
    await backend.emit({ type: "chunk", data: sse("Once upon") });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Once upon"));

    await userEvent.type(screen.getByLabelText("Message"), "Make it short{Enter}");
    expect(await screen.findByText("Sending after the current step")).toBeTruthy();
    checkForNewMessage();
    // The model's stream is ended, the reply kept as complete, and the new message goes next.
    await waitFor(() => expect(backend.cancelled).toHaveLength(1));
    await waitFor(() =>
      expect(lines()).toEqual([
        ["user", "Hello"],
        ["user", "Tell me a story"],
        ["assistant", "Once upon"],
        ["user", "Make it short"],
        ["assistant", ""],
      ]),
    );
    expect(parseChat(fs.files.get("lib-1/stream.md")!).chat.body.messages[2]!.meta?.status).toBe(
      "complete",
    );
    expect(screen.queryByText("Sending after the current step")).toBeNull();
    // Finish the new message's reply, so it isn't still running in the next test.
    await waitFor(() => expect(backend.requests()).toBe(2));
    await backend.emit({ type: "head", status: 200, headers: [] });
    await backend.emit({ type: "chunk", data: sse("Short.") + "data: [DONE]\n\n" });
    await backend.emit({ type: "end" });
    backend.finish();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop" })).toBeNull());
  });

  it("Ctrl+Enter holds the message until the reply is done", async () => {
    const backend = withProvider();
    render(ChatView, { chatId: "lib-1/stream.md" });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    await userEvent.type(screen.getByLabelText("Message"), "Tell me a story{Enter}");
    await backend.emit({ type: "head", status: 200, headers: [] });
    await backend.emit({ type: "chunk", data: sse("Once upon") });

    await userEvent.type(screen.getByLabelText("Message"), "Then what?{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Sends when it's done")).toBeTruthy();
    // The reply is not interrupted.
    await backend.emit({ type: "chunk", data: sse(" a time.") + "data: [DONE]\n\n" });
    await backend.emit({ type: "end" });
    backend.finish();
    await waitFor(() =>
      expect(lines()).toEqual([
        ["user", "Hello"],
        ["user", "Tell me a story"],
        ["assistant", "Once upon a time."],
        ["user", "Then what?"],
        ["assistant", ""],
      ]),
    );
  });

  it("Stop gives a waiting message back to the message box", async () => {
    const backend = withProvider();
    render(ChatView, { chatId: "lib-1/stream.md" });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    await userEvent.type(screen.getByLabelText("Message"), "Tell me a story{Enter}");
    await backend.emit({ type: "head", status: 200, headers: [] });
    await backend.emit({ type: "chunk", data: sse("Once upon") });
    await userEvent.type(screen.getByLabelText("Message"), "Then what?{Control>}{Enter}{/Control}");
    await screen.findByText("Sends when it's done");

    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.getByText("Stopped")).toBeTruthy());
    expect(screen.queryByText("Sends when it's done")).toBeNull();
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toContain("Then what?");
    expect(
      lines()
        .filter(([r]) => r === "user")
        .map(([, t]) => t),
    ).toEqual(["Hello", "Tell me a story"]);
  });

  it("Undo takes the message back and keeps the reply going", async () => {
    const backend = withProvider();
    render(ChatView, { chatId: "lib-1/stream.md" });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    await userEvent.type(screen.getByLabelText("Message"), "Tell me a story{Enter}");
    await backend.emit({ type: "head", status: 200, headers: [] });
    await backend.emit({ type: "chunk", data: sse("Once upon") });
    await userEvent.type(screen.getByLabelText("Message"), "Then what?{Control>}{Enter}{/Control}");
    await screen.findByText("Sends when it's done");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toContain("Then what?");
    await backend.emit({ type: "chunk", data: sse(" a time.") + "data: [DONE]\n\n" });
    await backend.emit({ type: "end" });
    backend.finish();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop" })).toBeNull());
    expect(lines().at(-1)).toEqual(["assistant", "Once upon a time."]);
  });

  it("keeps a waiting message as a draft when you leave the chat", async () => {
    const backend = withProvider();
    holdRedirectCheck();
    const view = render(ChatView, { chatId: "lib-1/stream.md" });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    await userEvent.type(screen.getByLabelText("Message"), "Tell me a story{Enter}");
    await backend.emit({ type: "head", status: 200, headers: [] });
    await backend.emit({ type: "chunk", data: sse("Once upon") });
    await userEvent.type(screen.getByLabelText("Message"), "Make it short{Enter}");
    await screen.findByText("Sending after the current step");
    view.unmount();
    expect(getDraft("lib-1/stream.md").text).toContain("Make it short");
  });
});
