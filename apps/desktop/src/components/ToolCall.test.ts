// @vitest-environment jsdom
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Tools"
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

## User

<!-- chat:msg {"id":"m_00000001"} -->
Find my Apollo notes

## Assistant

> [!info]- 2 tool calls
> **obsidian_search** \`{"query":"apollo"}\`
> **obsidian_delete** \`{"path":"Notes/x.md"}\`

<!-- chat:msg {"id":"m_00000002","status":"complete"} -->
Searching.

> [!tool]- obsidian_search · ok
> <!-- chat:tool {"id":"toolu_01A","status":"ok"} -->
> \`\`\`json
> {"query":"apollo"}
> \`\`\`
> \`\`\`text
> Notes/Apollo Program.md
> \`\`\`

> [!tool]- obsidian_delete · denied
> <!-- chat:tool {"id":"toolu_01B","status":"denied","reason":"You chose Deny"} -->
> \`\`\`json
> {"path":"Notes/x.md"}
> \`\`\`

You have one note: Apollo Program.
`;

describe("tool calls in the chat view", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("folds the calls into one line, each in plain words with its input and result", async () => {
    const fs = fakeFs();
    fs.files.set("lib-1/tools.md", CHAT);
    render(ChatView, { chatId: "lib-1/tools.md" });
    const log = await screen.findByRole("log");
    await waitFor(() => expect(log.textContent).toContain("You have one note"));
    // One line for the run, with the denial kept in view.
    const groups = [...log.querySelectorAll("details.tools")];
    expect(groups).toHaveLength(1);
    expect(groups[0]!.querySelector("summary")!.textContent!.replace(/\s+/g, " ").trim()).toBe(
      "Used 2 tools · 1 denied",
    );
    const calls = [...log.querySelectorAll("details.tool")];
    expect(
      calls.map((d) => d.querySelector("summary")!.textContent!.replace(/\s+/g, " ").trim()),
    ).toEqual(["Used obsidian search", "Used obsidian delete denied"]);
    expect(calls[0]!.textContent).toContain("obsidian_search");
    expect(calls[0]!.textContent).toContain('{"query":"apollo"}');
    expect(calls[0]!.textContent).toContain("Notes/Apollo Program.md");
    expect(calls[1]!.textContent).toContain("You chose Deny");
    // Text before and after the calls is shown; the [!info] summary isn't.
    expect(log.textContent).toContain("Searching.");
    expect(log.textContent).not.toContain("2 tool calls");
  });
});
