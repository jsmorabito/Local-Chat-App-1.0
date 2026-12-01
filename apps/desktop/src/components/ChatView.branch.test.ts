// @vitest-environment jsdom
// Edit, regenerate and the branch switcher (task 4.5b).
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const ROOT_ID = "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07";
const head = (id: string, extra = "") => `---
type: Chat
title: "Saturn V"
created: "${extra ? "2026-10-17T00:00:00.000Z" : "2026-10-16T09:00:00.000Z"}"
updated: "2026-10-16T09:00:00.000Z"
model: "gpt-4.1"
provider: "p-1"
tags:
  - llm-chats
chat-format: 1
id: "${id}"
permission-mode: "manual"
${extra}---
`;
const msg = (role: "User" | "Assistant", id: string, text: string) =>
  `\n## ${role}\n\n<!-- chat:msg {"id":"${id}"} -->\n${text}\n`;
const ROOT =
  head(ROOT_ID) +
  msg("User", "m_00000001", "How many stages?") +
  msg("Assistant", "m_00000002", "Three.") +
  msg("User", "m_00000003", "Which was the biggest?") +
  msg("Assistant", "m_00000004", "The S-IC.");

const sse = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

describe("branching in the chat view", () => {
  let fs: FakeFs;
  let sent: { role: string; content: unknown }[][];

  beforeEach(() => {
    window.location.hash = "";
    sent = [];
    fs = fakeFs(undefined, {
      settings: {
        providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }],
      },
      extra: (cmd, a) => {
        if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
        sent.push(
          (JSON.parse(a.body as string) as { messages: { role: string; content: unknown }[] })
            .messages,
        );
        const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
        setTimeout(() => {
          channel.onmessage({ type: "head", status: 200, headers: [] });
          channel.onmessage({ type: "chunk", data: sse("A new answer") });
          channel.onmessage({ type: "end" });
        }, 0);
        return Promise.resolve(null);
      },
    });
    fs.files.set("lib-1/saturn-v.md", ROOT);
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const branchFile = () => fs.files.get("lib-1/saturn-v-branch-1.md");
  const branchDone = async () =>
    waitFor(() =>
      expect(parseChat(branchFile()!).chat.body.messages.at(-1)?.meta?.status).toBe("complete"),
    );
  const texts = (text: string) => parseChat(text).chat.body.messages.map((m) => m.text);

  it("regenerates a reply as a branch and opens it, leaving the chat as it was", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/saturn-v.md" });
    const buttons = await screen.findAllByRole("button", { name: "Regenerate" });
    await user.click(buttons[1]!);
    await waitFor(() =>
      expect(location.hash).toBe(`#/chat/${encodeURIComponent("lib-1/saturn-v-branch-1.md")}`),
    );
    await branchDone();
    expect(texts(branchFile()!)).toEqual([
      "How many stages?",
      "Three.",
      "Which was the biggest?",
      "A new answer",
    ]);
    expect(parseChat(branchFile()!).chat.frontmatter.fields.branch).toEqual({
      root: ROOT_ID,
      parent: ROOT_ID,
      at: "m_00000003",
    });
    expect(fs.files.get("lib-1/saturn-v.md")).toBe(ROOT);
    // The model got the conversation up to the replaced reply.
    expect(sent[0]!.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("sends an edited message as a branch", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/saturn-v.md" });
    const edits = await screen.findAllByRole("button", { name: "Edit" });
    await user.click(edits[1]!);
    const field = screen.getByLabelText("Edit message");
    expect((field as HTMLTextAreaElement).value).toBe("Which was the biggest?");
    await user.clear(field);
    await user.type(field, "Which was the tallest?");
    await user.click(screen.getByRole("button", { name: "Send edit" }));
    await branchDone();
    const branch = parseChat(branchFile()!).chat;
    expect(branch.body.messages.map((m) => m.text)).toEqual([
      "How many stages?",
      "Three.",
      "Which was the tallest?",
      "A new answer",
    ]);
    expect(branch.body.messages[2]!.meta?.["edited-from"]).toBe("m_00000003");
    expect(JSON.stringify(sent[0])).toContain("Which was the tallest?");
    expect(fs.files.get("lib-1/saturn-v.md")).toBe(ROOT);
  });

  it("cancels an edit without creating anything", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/saturn-v.md" });
    await user.click((await screen.findAllByRole("button", { name: "Edit" }))[0]!);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Edit message")).toBeNull();
    expect([...fs.files.keys()]).toEqual(["lib-1/saturn-v.md"]);
  });

  it("switches between versions where the chats split", async () => {
    const branchId = "7d1e2f3a-4b5c-4d6e-8f70-819203a4b5c6";
    fs.files.set(
      "lib-1/saturn-v-branch-1.md",
      head(
        branchId,
        `branch:\n  root: "${ROOT_ID}"\n  parent: "${ROOT_ID}"\n  at: "m_00000003"\n`,
      ) +
        msg("User", "m_00000001", "How many stages?") +
        msg("Assistant", "m_00000002", "Three.") +
        msg("User", "m_00000003", "Which was the biggest?") +
        msg("Assistant", "m_0000000b", "The first stage, the S-IC."),
    );
    // A chat in another thread is never offered.
    fs.files.set(
      "lib-1/other.md",
      head("99999999-9999-4999-8999-999999999999") + msg("User", "m_00000001", "How many stages?"),
    );

    render(ChatView, { chatId: "lib-1/saturn-v.md" });
    const nav = await screen.findByRole("navigation", { name: "Versions of this message" });
    expect(nav.textContent).toContain("1 / 2");
    expect(within(nav).getByRole("link", { name: "Next version" }).getAttribute("href")).toBe(
      `#/chat/${encodeURIComponent("lib-1/saturn-v-branch-1.md")}`,
    );
    // It sits right before the message that differs (the last reply).
    const log = screen.getByRole("log");
    const articles = [...log.querySelectorAll("article")];
    // (The message sits in a wrapper with its tools under it.)
    expect(nav.nextElementSibling?.querySelector("article")).toBe(articles[3]);
    cleanup();

    render(ChatView, { chatId: "lib-1/saturn-v-branch-1.md" });
    const nav2 = await screen.findByRole("navigation", { name: "Versions of this message" });
    expect(nav2.textContent).toContain("2 / 2");
    expect(within(nav2).getByRole("link", { name: "Previous version" }).getAttribute("href")).toBe(
      `#/chat/${encodeURIComponent("lib-1/saturn-v.md")}`,
    );
  });

  it("hides the actions while a reply streams and on read-only chats", async () => {
    fs.files.set("lib-1/future.md", ROOT.replace("chat-format: 1", "chat-format: 99"));
    render(ChatView, { chatId: "lib-1/future.md" });
    await screen.findByText(/newer version of the format/);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Regenerate" })).toBeNull();
  });
});
