// @vitest-environment jsdom
// Reply buttons (`suggest_replies`) and Connect cards (`offer_connection`) in the chat view.
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const head = `---
type: Chat
title: "Connections"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: "m"
provider: "p-1"
tags:
  - llm-chats
chat-format: 1
id: "11111111-2222-4333-8444-555555555555"
permission-mode: "manual"
---
`;

const reply = (id: string, replies: string[], status = "ok") => `## Assistant

<!-- chat:msg {"id":"${id}","status":"complete"} -->
You can connect Linear or GitHub.

> [!tool]- suggest_replies · ${status}
> <!-- chat:tool {"id":"toolu_${id}","status":"${status}"} -->
> \`\`\`json
> ${JSON.stringify({ replies })}
> \`\`\`
> \`\`\`text
> Showed reply buttons.
> \`\`\`
`;

const user = (id: string, text: string) => `## User

<!-- chat:msg {"id":"${id}"} -->
${text}
`;

describe("suggested replies in the chat view", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("shows the latest reply's suggestions as buttons", async () => {
    const fs = fakeFs();
    fs.files.set(
      "lib-1/c.md",
      `${head}\n${user("m_00000001", "what connections are available?")}\n${reply("m_00000002", ["Connect Linear", "Connect GitHub"])}`,
    );
    render(ChatView, { chatId: "lib-1/c.md" });
    const group = await screen.findByRole("group", { name: "Suggested replies" });
    const labels = [...group.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels).toEqual(["Connect Linear", "Connect GitHub"]);
  });

  it("shows nothing once the user has written again, or for a refused call", async () => {
    const fs = fakeFs();
    fs.files.set(
      "lib-1/c.md",
      `${head}\n${user("m_00000001", "hi")}\n${reply("m_00000002", ["Connect Linear"])}\n${user("m_00000003", "never mind")}\n${reply("m_00000004", ["Yes"], "error")}`,
    );
    render(ChatView, { chatId: "lib-1/c.md" });
    const log = await screen.findByRole("log");
    await waitFor(() => expect(log.textContent).toContain("never mind"));
    expect(screen.queryByRole("group", { name: "Suggested replies" })).toBeNull();
  });

  it("sends a clicked reply without the files waiting in the message box", async () => {
    const clicker = userEvent.setup();
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: "Sure" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
    const fs = fakeFs(undefined, {
      settings: { providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "m" }] },
      extra: (cmd, a) => {
        if (cmd === "choose_attachments")
          return [
            { name: "photo.png", type: "image/png", size: 8, link: "attachments/x/photo.png" },
          ];
        if (cmd === "provider_request") {
          const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
          setTimeout(() => {
            channel.onmessage({ type: "head", status: 200, headers: [] });
            channel.onmessage({ type: "chunk", data: sse });
            channel.onmessage({ type: "end" });
          }, 0);
          return Promise.resolve(null);
        }
        throw new Error(`unexpected ${cmd}`);
      },
    });
    fs.files.set(
      "lib-1/c.md",
      `${head}\n${user("m_00000001", "what connections are available?")}\n${reply("m_00000002", ["Connect GitHub"])}`,
    );
    render(ChatView, { chatId: "lib-1/c.md" });
    await clicker.click(await screen.findByRole("button", { name: "Attach files" }));
    expect(await screen.findByText("photo.png")).toBeTruthy();

    await clicker.click(await screen.findByRole("button", { name: "Connect GitHub" }));
    await waitFor(() =>
      expect(parseChat(fs.files.get("lib-1/c.md")!).chat.body.messages.at(-1)?.meta?.status).toBe(
        "complete",
      ),
    );
    const sent = parseChat(fs.files.get("lib-1/c.md")!)
      .chat.body.messages.filter((m) => m.role === "user")
      .at(-1)!;
    expect(sent.parts).toEqual([{ type: "text", text: "Connect GitHub" }]);
    // Still in the message box for the user's own next message.
    expect(screen.getByText("photo.png")).toBeTruthy();
  });

  it("shows no buttons on a chat it can only read", async () => {
    const fs = fakeFs();
    fs.files.set(
      "lib-1/c.md",
      `${head.replace("chat-format: 1", "chat-format: 2")}\n${user("m_00000001", "hi")}\n${reply("m_00000002", ["Connect GitHub"])}`,
    );
    render(ChatView, { chatId: "lib-1/c.md" });
    expect(await screen.findByText(/newer version of the format/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Suggested replies" })).toBeNull();
  });
});
