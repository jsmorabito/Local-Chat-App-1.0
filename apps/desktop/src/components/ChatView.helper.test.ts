// @vitest-environment jsdom
// The summary of an old part of a long chat is written by the helper model when one is set.
import { newChat, serializeChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

/** A channel of 71 short messages, more than the 60 sent, ending with the user's. */
function channel() {
  const chat = newChat({
    title: "long",
    created: "2026-10-16T09:00:00.000Z",
    updated: "2026-10-16T09:00:00.000Z",
    model: "gpt-4.1",
    provider: "p-1",
    tags: ["llm-chats", "channel"],
    id: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07",
  });
  for (let i = 0; i < 71; i++) {
    const id = `m_${String(i).padStart(8, "0")}`;
    chat.body.messages.push(
      i % 2 === 0
        ? { role: "user", meta: { id }, text: `question ${i}` }
        : { role: "assistant", meta: { id, status: "complete" }, text: `answer ${i}` },
    );
  }
  return serializeChat(chat);
}

describe("the helper model in the chat view", () => {
  let bodies: { model: string; messages: { content: unknown }[] }[];

  function setup(helperModel: { providerId: string; model: string } | null) {
    bodies = [];
    const fs = fakeFs(undefined, {
      settings: {
        providers: [
          { id: "p-1", label: "Main", preset: "openai", defaultModel: "gpt-4.1", useTools: false },
          { id: "p-2", label: "Cheap", preset: "openai", defaultModel: "tiny", useTools: false },
        ],
        helperModel,
      },
      extra: (cmd, args) => {
        if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
        const channelOut = args.onEvent as { onmessage: (e: HttpEvent) => void };
        const listing = args.path === "models";
        if (!listing) bodies.push(JSON.parse(args.body as string));
        setTimeout(() => {
          channelOut.onmessage({ type: "head", status: 200, headers: [] });
          channelOut.onmessage({ type: "chunk", data: listing ? '{"data":[]}' : sse });
          channelOut.onmessage({ type: "end" });
        }, 0);
        return Promise.resolve(null);
      },
    });
    fs.files.set("lib-1/long.md", channel());
  }

  beforeEach(() => (bodies = []));
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  async function send() {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/long.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    await user.type(box, "Hi{Enter}");
    await waitFor(() => expect(bodies.length).toBeGreaterThanOrEqual(2));
    // The reply goes on after the summary; give it the chance to arrive.
    await new Promise((r) => setTimeout(r, 50));
  }

  it("has the helper model write the summary and the chat's own model write the reply", async () => {
    setup({ providerId: "p-2", model: "tiny" });
    await send();
    expect(bodies.map((b) => b.model)).toEqual(["tiny", "gpt-4.1"]);
  });

  it("uses the chat's own model for both without one", async () => {
    setup(null);
    await send();
    expect(bodies.map((b) => b.model)).toEqual(["gpt-4.1", "gpt-4.1"]);
  });
});
