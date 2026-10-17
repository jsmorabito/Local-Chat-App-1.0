// @vitest-environment jsdom
// Switching provider and model mid-chat (task 4.1).
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Switch"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: "gpt-4o"
provider: "openai"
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

const PROVIDERS = [
  { id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" },
  { id: "p-2", label: "Local", preset: "ollama", defaultModel: "llama3.3" },
];

const sse = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

describe("switching models mid-chat", () => {
  let fs: FakeFs;
  let requests: { providerId: string; model: string }[];

  beforeEach(() => {
    requests = [];
    fs = fakeFs(undefined, {
      settings: { providers: PROVIDERS },
      extra: (cmd, args) => {
        if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
        const model = (JSON.parse(args.body as string) as { model: string }).model;
        requests.push({ providerId: args.providerId as string, model });
        const channel = args.onEvent as { onmessage: (e: HttpEvent) => void };
        setTimeout(() => {
          channel.onmessage({ type: "head", status: 200, headers: [] });
          channel.onmessage({ type: "chunk", data: sse(`from ${model}`) });
          channel.onmessage({ type: "end" });
        }, 0);
        return Promise.resolve(null);
      },
    });
    fs.files.set("lib-1/switch.md", CHAT);
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  /** The composer, once the chat has loaded and it accepts input. */
  const ready = async () => {
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    return box;
  };

  const replies = () =>
    parseChat(fs.files.get("lib-1/switch.md")!)
      .chat.body.messages.filter((m) => m.role === "assistant")
      .map((m) => ({ text: m.text, model: m.meta?.model, provider: m.meta?.provider }));

  it("starts from the chat's model, then records each reply's own model and provider", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/switch.md" });
    // The plugin wrote provider "openai": that maps to the configured OpenAI provider.
    const provider = (await screen.findByLabelText("Provider")) as HTMLSelectElement;
    const model = screen.getByLabelText("Model") as HTMLInputElement;
    await waitFor(() => expect(model.value).toBe("gpt-4o"));
    expect(provider.value).toBe("p-1");

    await user.type(await ready(), "First{Enter}");
    await waitFor(() => expect(replies()[0]?.text).toBe("from gpt-4o"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());

    await user.selectOptions(provider, "p-2");
    expect(model.value).toBe("llama3.3");
    await user.clear(model);
    await user.type(model, "qwen3");
    await user.type(await ready(), "Second{Enter}");
    await waitFor(() => expect(replies().at(-1)?.text).toBe("from qwen3"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());

    expect(requests).toEqual([
      { providerId: "p-1", model: "gpt-4o" },
      { providerId: "p-2", model: "qwen3" },
    ]);
    expect(replies()).toEqual([
      { text: "from gpt-4o", model: "gpt-4o", provider: "p-1" },
      { text: "from qwen3", model: "qwen3", provider: "p-2" },
    ]);
    // The chat remembers the last choice for next time.
    await waitFor(() =>
      expect(parseChat(fs.files.get("lib-1/switch.md")!).chat.frontmatter.fields).toMatchObject({
        model: "qwen3",
        provider: "p-2",
      }),
    );
    // Each reply shows who wrote it.
    expect(screen.getByText("gpt-4o · Work")).toBeTruthy();
    expect(await screen.findByText("qwen3 · Local")).toBeTruthy();
  });

  it("asks for a model when the field is empty", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/switch.md" });
    const model = (await screen.findByLabelText("Model")) as HTMLInputElement;
    await waitFor(() => expect(model.value).toBe("gpt-4o"));
    await user.clear(model);
    await user.type(await ready(), "Hi{Enter}");
    expect(await screen.findByText(/Choose a model for Work/)).toBeTruthy();
    expect(requests).toEqual([]);
  });
});
