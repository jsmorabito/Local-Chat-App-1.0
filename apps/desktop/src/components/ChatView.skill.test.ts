// @vitest-environment jsdom
// "Save as skill" in a chat's ⋯ menu: shown only with an agent folder, and it sends the request.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Report"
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
Write the weekly report.
`;

const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

function setup(agentLibrary?: string, providerExtra: Record<string, unknown> = {}) {
  const sent: string[] = [];
  const fs = fakeFs(undefined, {
    settings: {
      providers: [
        { id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1", ...providerExtra },
      ],
      ...(agentLibrary ? { agentLibrary } : {}),
    },
    extra: (cmd, args) => {
      if (cmd === "list_skills")
        return Promise.resolve([
          { name: "Weekly report", description: "Write the report", folder: "Skills/weekly" },
        ]);
      if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
      const body = JSON.parse(args.body as string) as {
        messages: { role: string; content: string }[];
      };
      sent.push(body.messages.filter((m) => m.role === "user").at(-1)?.content ?? "");
      const channel = args.onEvent as { onmessage: (e: HttpEvent) => void };
      setTimeout(() => {
        channel.onmessage({ type: "head", status: 200, headers: [] });
        channel.onmessage({ type: "chunk", data: sse });
        channel.onmessage({ type: "end" });
      }, 0);
      return Promise.resolve(null);
    },
  });
  fs.files.set("lib-1/report.md", CHAT);
  fs.files.set(
    "lib-1/limited.md",
    CHAT.replace('permission-mode: "manual"', 'permission-mode: "manual"\nfolders:\n  - other-lib'),
  );
  return sent;
}

describe("Save as skill", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("is in the menu only when an agent folder is chosen", async () => {
    setup();
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/report.md" });
    await user.click(await screen.findByRole("button", { name: "Chat actions" }));
    expect(screen.getByRole("menuitem", { name: /System prompt/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Save as skill" })).toBeNull();
  });

  it("asks the assistant to call save_skill in the agent folder", async () => {
    const sent = setup("lib-1");
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/report.md" });
    await user.click(await screen.findByRole("button", { name: "Chat actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Save as skill" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toContain("save_skill");
    expect(sent[0]).toContain('library "');
  });

  it("is left out when the model gets no tools", async () => {
    setup("lib-1", { useTools: false });
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/report.md" });
    await user.click(await screen.findByRole("button", { name: "Chat actions" }));
    expect(screen.getByRole("menuitem", { name: /System prompt/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Save as skill" })).toBeNull();
  });

  it("is left out when the chat is limited to folders without the agent folder", async () => {
    setup("lib-1");
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/limited.md" });
    await user.click(await screen.findByRole("button", { name: "Chat actions" }));
    expect(screen.getByRole("menuitem", { name: /System prompt/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Save as skill" })).toBeNull();
  });

  it("offers commands and the agent folder's skills when you type a slash", async () => {
    const sent = setup("lib-1");
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/report.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    await user.type(box, "/");
    await waitFor(() =>
      expect(
        within(screen.getByRole("listbox", { name: "Commands" }))
          .getAllByRole("option")
          .map((o) => o.textContent?.trim().split(" ")[0]),
      ).toEqual(["/remember", "/search", "/save-skill", "/prompt", "/weekly-report"]),
    );
    await user.click(
      within(screen.getByRole("listbox", { name: "Commands" })).getByRole("option", {
        name: /weekly-report/,
      }),
    );
    expect(box.value).toBe("/weekly-report ");
    // What is sent, and what the model reads, is the command's own words and yours.
    await user.type(box, "summarize last week{Enter}");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toBe('Use the "Weekly report" skill to summarize last week');
  });

  it("offers only what works without an agent folder", async () => {
    setup();
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/report.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    // A draft kept from the test before would be in the box.
    await user.clear(box);
    await user.type(box, "/");
    await waitFor(() =>
      expect(
        within(screen.getByRole("listbox", { name: "Commands" }))
          .getAllByRole("option")
          .map((o) => o.textContent?.trim().split(" ")[0]),
      ).toEqual(["/search", "/prompt"]),
    );
  });
});
