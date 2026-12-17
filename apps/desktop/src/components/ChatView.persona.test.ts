// @vitest-environment jsdom
// A chat reply carries the agent folder's Persona.md in its system prompt.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Hello"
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
Hi.
`;

const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

const reference: Record<string, string> = {
  "Persona.md": "Warm and brief. Call me Sam.",
  "AGENTS.md": "Write reports in /Reports.",
};

function setup() {
  const systems: string[] = [];
  const fs = fakeFs(undefined, {
    settings: {
      providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }],
      agentLibrary: "lib-1",
    },
    extra: (cmd, args) => {
      if (cmd === "list_skills") return Promise.resolve([]);
      if (cmd === "read_reference_file") {
        const text = reference[String(args.path)];
        return text === undefined
          ? Promise.reject(new Error("missing"))
          : Promise.resolve({ text, truncated: false });
      }
      if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
      const body = JSON.parse(args.body as string) as {
        messages: { role: string; content: string }[];
      };
      systems.push(body.messages.find((m) => m.role === "system")?.content ?? "");
      const channel = args.onEvent as { onmessage: (e: HttpEvent) => void };
      setTimeout(() => {
        channel.onmessage({ type: "head", status: 200, headers: [] });
        channel.onmessage({ type: "chunk", data: sse });
        channel.onmessage({ type: "end" });
      }, 0);
      return Promise.resolve(null);
    },
  });
  fs.files.set("lib-1/hello.md", CHAT);
  return systems;
}

afterEach(() => {
  cleanup();
  clearMocks();
});

describe("the persona in a chat", () => {
  it("is sent with the reply, before the instructions", async () => {
    const systems = setup();
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/hello.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    await user.type(box, "Hello{Enter}");
    await waitFor(() => expect(systems).toHaveLength(1));
    const system = systems[0]!;
    expect(system).toContain("## Persona");
    expect(system).toContain("Warm and brief. Call me Sam.");
    expect(system.indexOf("Warm and brief")).toBeLessThan(system.indexOf("Write reports"));
  });
});
