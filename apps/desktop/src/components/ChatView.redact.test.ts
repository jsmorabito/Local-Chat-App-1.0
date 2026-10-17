// @vitest-environment jsdom
// Secret redaction in the chat view (task 4.6): said while typing, shown on the reply, and the
// chat file keeps what was typed.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { Settings } from "../lib/backend";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { FAKE_GITHUB_TOKEN as TOKEN } from "../test-support/secrets";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Keys"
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

<!-- chat:msg {"id":"m_00000001"} -->
Hello
`;

const sse = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

describe("redaction in the chat view", () => {
  let fs: FakeFs;
  let bodies: string[];

  function setup(redaction?: Partial<Settings["redaction"]>) {
    bodies = [];
    fs = fakeFs(undefined, {
      settings: {
        providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }],
        ...(redaction
          ? {
              redaction: {
                apiKeys: true,
                tokens: true,
                jwt: true,
                privateKeys: true,
                cardNumbers: true,
                ...redaction,
              },
            }
          : {}),
      },
      extra: (cmd, a) => {
        if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
        bodies.push(a.body as string);
        const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
        setTimeout(() => {
          channel.onmessage({ type: "head", status: 200, headers: [] });
          channel.onmessage({ type: "chunk", data: sse("Noted") });
          channel.onmessage({ type: "end" });
        }, 0);
        return Promise.resolve(null);
      },
    });
    fs.files.set("lib-1/keys.md", CHAT);
  }
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const ready = async () => {
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    await screen.findByLabelText("Provider");
    return box;
  };
  const done = async () => {
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());
    await waitFor(() => expect(fs.files.get("lib-1/keys.md")).toContain('"status":"complete"'));
  };

  it("says what will be hidden, hides it from the model, and shows it on the reply", async () => {
    setup();
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/keys.md" });
    const box = await ready();
    await user.click(box);
    await user.paste(`My token is ${TOKEN}`);
    expect(await screen.findByText("Hidden from the model when sent: 1 API key")).toBeTruthy();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toContain(TOKEN);
    expect(bodies[0]).toContain("[REDACTED:api_key#1]");
    expect(await screen.findByText("Hidden from the model: 1 API key")).toBeTruthy();
    // The chat file keeps what was typed.
    expect(fs.files.get("lib-1/keys.md")).toContain(TOKEN);
    await done();
  });

  it("sends a category the user turned off", async () => {
    setup({ apiKeys: false });
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/keys.md" });
    const box = await ready();
    await user.click(box);
    await user.paste(`My token is ${TOKEN}`);
    expect(screen.queryByText(/Hidden from the model when sent/)).toBeNull();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toContain(TOKEN);
    await done();
    expect(screen.queryByText(/Hidden from the model:/)).toBeNull();
  });
});
