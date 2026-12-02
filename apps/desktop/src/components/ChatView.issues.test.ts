// @vitest-environment jsdom
// A reply that made an issue shows a card for it, and links to issues become chips with the
// title and status from the tool results in the chat.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const PROVIDER = { id: "p1", label: "Test", preset: "openai", defaultModel: "gpt-4.1" };
const KEY = "lib-1/issues.md";
const ISSUE = {
  identifier: "TAS-4",
  title: "In-app plugins",
  priority: 0,
  state: { name: "Backlog", type: "backlog", color: "#8a919e" },
  url: "https://tasks.example.com/issue/TAS-4",
};
const CHAT = `---
type: Chat
title: "issues"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: "gpt-4.1"
provider: "p1"
tags:
  - llm-chats
chat-format: 1
id: "22222222-3333-4444-8555-666666666666"
permission-mode: "manual"
---
## User

<!-- chat:msg {"id":"u1"} -->
Add a task.

## Assistant

<!-- chat:msg {"id":"a1","status":"complete"} -->
> [!tool]- create_issue · ok
> <!-- chat:tool {"id":"toolu_1","status":"ok"} -->
> \`\`\`json
> {"title":"In-app plugins"}
> \`\`\`
> \`\`\`text
> ${JSON.stringify(ISSUE)}
> \`\`\`

Made [TAS-4](${ISSUE.url}) for you.
`;

describe("issues in a chat", () => {
  beforeEach(() => {
    localStorage.clear();
    const fs = fakeFs(undefined, { settings: { providers: [PROVIDER] as never } });
    fs.files.set(KEY, CHAT);
  });
  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
  });

  it("shows a card for the made issue and a titled chip in the text", async () => {
    render(ChatView, { chatId: KEY });
    expect(await screen.findByRole("button", { name: "Open TAS-4" })).toBeTruthy();
    const chip = await screen.findByRole("link", { name: "Open task: TAS-4 In-app plugins" });
    expect(chip.querySelector("svg.issue-icon")).toBeTruthy();
    expect(screen.getAllByText("Backlog").length).toBeGreaterThan(0);
  });
});
