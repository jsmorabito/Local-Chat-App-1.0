// @vitest-environment jsdom
// A chat in a project (task 8.2a): every reply gets the project's instructions and reference
// files before the chat's own system prompt, read fresh each time.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import fixtureProject from "../../../../fixtures/vault/AI/Projects/apollo-research/PROJECT.md?raw";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const chat = (extra: string) => `---
type: Chat
title: "In a project"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: ""
provider: ""
tags:
  - llm-chats
${extra}chat-format: 1
id: "11111111-2222-4333-8444-555555555555"
system-prompt: "Be brief."
---

## User

<!-- chat:msg {"id":"m_00000001"} -->
Hello
`;

describe("project context in the chat view", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const run = async (frontmatter: string, path = "LLM Chats/p.md", context?: () => string) => {
    const bodies: string[] = [];
    const reads: string[] = [];
    const fs = fakeFs(undefined, {
      settings: {
        providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }],
      },
      projects: {
        projects: [
          {
            libraryId: "lib-1",
            libraryLabel: "Vault",
            folder: "AI/Projects/apollo-research",
            slug: "apollo-research",
            path: "AI/Projects/apollo-research/PROJECT.md",
            text: fixtureProject,
            version: "v",
            modifiedMs: 1,
          },
        ],
        projectsFolders: [],
        problems: [],
      },
      extra: (cmd, a) => {
        switch (cmd) {
          case "code_folder_info":
            return {
              label: "app",
              path: "/x/app",
              instructionsName: "CLAUDE.md",
              instructions: "Run the tests.",
            };
          case "read_reference_file":
            reads.push(`${a.library as string}:${a.path as string}`);
            return { text: "Apollo 11 landed in 1969.", truncated: false };
          case "provider_request": {
            bodies.push(a.body as string);
            const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
            const data = `data: ${JSON.stringify({ choices: [{ delta: { content: "Hi." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
            setTimeout(() => {
              channel.onmessage({ type: "head", status: 200, headers: [] });
              channel.onmessage({ type: "chunk", data });
              channel.onmessage({ type: "end" });
            }, 0);
            return Promise.resolve(null);
          }
          case "provider_cancel":
            return null;
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
    });
    fs.files.set(`lib-1/${path}`, chat(frontmatter));
    const user = userEvent.setup();
    render(ChatView, { props: { chatId: `lib-1/${path}`, ...(context ? { context } : {}) } });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    await screen.findByLabelText("Provider");
    await user.type(box, "Go{Enter}");
    await waitFor(() => expect(bodies).toHaveLength(1));
    return { system: JSON.parse(bodies[0]!).messages[0], reads };
  };

  it("sends the project's instructions and reference files before the chat's prompt", async () => {
    const { system, reads } = await run(
      'project: "Apollo research"\nproject-id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44"\n',
    );
    expect(system.role).toBe("system");
    expect(system.content).toBe(
      [
        "# Project Instructions: Apollo research\n\nAnswer as a careful space historian. Cite note names when you use them.",
        "# Pinned Project Notes\n\n### Apollo Program\nPath: `Notes/Apollo Program.md`\n\nApollo 11 landed in 1969.",
        '# Artifacts for this project\n\nThis chat belongs to the project "Apollo research". When you make an artifact with create_artifact, pass project "Apollo research" so the page is saved in the project\'s folder.',
        "Be brief.",
      ].join("\n\n---\n\n"),
    );
    expect(reads).toEqual(["lib-1:Notes/Apollo Program.md"]);
  });

  it("keeps the side panel's context in a coding chat, without the artifact note", async () => {
    const { system } = await run(
      'project-id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44"\ncode-folder: "code-1"\n',
      "LLM Chats/p.md",
      () => "You are looking at the Projects page.",
    );
    expect(system.content).toContain("The code folder is /x/app.");
    expect(system.content).toContain("Run the tests.");
    expect(system.content).toContain("# Project Instructions: Apollo research");
    expect(system.content).toContain("You are looking at the Projects page.");
    expect(system.content).not.toContain("create_artifact");
  });

  it("finds a version 0 member by its folder", async () => {
    const { system } = await run("", "AI/Projects/apollo-research/chats/old.md");
    expect(system.content).toContain("# Project Instructions: Apollo research");
  });

  it("adds nothing for a chat outside any project", async () => {
    const { system, reads } = await run("");
    expect(system.content).toBe("Be brief.");
    expect(reads).toEqual([]);
  });

  it("says so when the chat's project is gone", async () => {
    const { system } = await run('project-id: "no-such-project"\n');
    expect(system.content).toBe("Be brief.");
    expect(await screen.findByText(/project wasn't found/)).toBeTruthy();
  });
});
