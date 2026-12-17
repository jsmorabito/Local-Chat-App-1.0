// @vitest-environment jsdom
// Putting a chat in a project from the chat view, or taking it out (task 8.2c).
import { parseChat, parseProject } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fixtureProject from "../../../../fixtures/vault/AI/Projects/apollo-research/PROJECT.md?raw";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Loose"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: ""
provider: ""
tags:
  - llm-chats
chat-format: 1
id: "11111111-2222-4333-8444-555555555555"
---

## User

<!-- chat:msg {"id":"m_00000001"} -->
Hello
`;
const GARDEN = "---\nname: Garden\ndescription: x\npinned-notes: []\n---\n\nBe brief.\n";

describe("the project picker in the chat view", () => {
  let fs: FakeFs;
  let projectFiles: Map<string, string>;

  beforeEach(() => {
    projectFiles = new Map([
      ["AI/Projects/apollo-research/PROJECT.md", fixtureProject],
      ["AI/Projects/garden/PROJECT.md", GARDEN],
    ]);
    const listing = () => ({
      projects: [...projectFiles.entries()].map(([path, text]) => ({
        libraryId: "lib-1",
        libraryLabel: "Vault",
        folder: path.replace(/\/PROJECT\.md$/, ""),
        slug: path.split("/").at(-2),
        path,
        text,
        version: `v-${text.length}`,
        modifiedMs: 1,
      })),
      projectsFolders: [],
      problems: [],
    });
    fs = fakeFs(undefined, {
      get projects() {
        return listing();
      },
      extra: (cmd, a) => {
        if (cmd === "write_project") {
          projectFiles.set(a.path as string, a.text as string);
          return { status: "written", version: "v-new", modifiedMs: 2 };
        }
        throw new Error(`unexpected ${cmd}`);
      },
    });
    fs.files.set("lib-1/loose.md", CHAT);
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const show = async () => {
    render(ChatView, { chatId: "lib-1/loose.md" });
    const select = (await screen.findByLabelText("Project")) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    return select;
  };
  const fields = () => parseChat(fs.files.get("lib-1/loose.md")!).chat.frontmatter.fields;

  it("puts the chat in a project and takes it out again", async () => {
    const user = userEvent.setup();
    const select = await show();
    expect(select.value).toBe("");
    await user.selectOptions(select, "lib-1/AI/Projects/apollo-research");
    await waitFor(() =>
      expect(fields()).toMatchObject({
        projectId: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44",
        project: "Apollo research",
      }),
    );
    expect(select.value).toBe("lib-1/AI/Projects/apollo-research");
    expect(screen.getByRole("link", { name: "Open project" }).getAttribute("href")).toBe(
      `#/projects/${encodeURIComponent("lib-1/AI/Projects/apollo-research")}`,
    );
    await user.selectOptions(select, "");
    await waitFor(() => expect(fields().projectId).toBeUndefined());
    expect(fields().project).toBeUndefined();
    // The chat itself is untouched.
    expect(parseChat(fs.files.get("lib-1/loose.md")!).chat.body.messages[0]!.text).toBe("Hello");
  });

  it("gives a plugin project an id when a chat joins it", async () => {
    const user = userEvent.setup();
    const select = await show();
    await user.selectOptions(select, "lib-1/AI/Projects/garden");
    await waitFor(() => expect(fields().project).toBe("Garden"));
    const id = parseProject(projectFiles.get("AI/Projects/garden/PROJECT.md")!, "garden").project
      .id;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(fields().projectId).toBe(id);
    expect(projectFiles.get("AI/Projects/garden/PROJECT.md")).toContain("Be brief.");
  });

  it("shows a chat whose project is gone, and lets it leave", async () => {
    fs.files.set(
      "lib-1/loose.md",
      CHAT.replace("chat-format: 1\n", 'chat-format: 1\nproject-id: "gone"\n'),
    );
    const user = userEvent.setup();
    const select = await show();
    await waitFor(() => expect(select.value).toBe("missing"));
    await user.selectOptions(select, "");
    await waitFor(() => expect(fields().projectId).toBeUndefined());
  });

  it("can be set on a new chat before it has a file", async () => {
    const user = userEvent.setup();
    render(ChatView, {});
    const select = (await screen.findByLabelText("Project")) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    await user.selectOptions(select, "lib-1/AI/Projects/apollo-research");
    expect(select.value).toBe("lib-1/AI/Projects/apollo-research");
    expect(screen.getByRole("link", { name: "Open project" })).toBeTruthy();
    // Nothing is written until the chat is created.
    expect(projectFiles.get("AI/Projects/apollo-research/PROJECT.md")).toBe(fixtureProject);
  });

  it("is hidden when there are no projects", async () => {
    projectFiles.clear();
    render(ChatView, { chatId: "lib-1/loose.md" });
    await screen.findByLabelText("Message");
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByLabelText("Project")).toBeNull();
  });
});
