// @vitest-environment jsdom
// The permission gate in the chat (task 5.2b): the approval prompt, allow, deny, a call blocked
// by a hard limit, and cancelling while a call waits. Rust's gate is faked at the IPC boundary.
import { parseChat, type ToolPart } from "@local-chat/chat-format";
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetApprovals } from "../lib/approvals";
import type { GateOutcome } from "../lib/backend";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Tools"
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

const TOOL = {
  name: "write_note",
  description: "Write a note",
  inputSchema: { type: "object", properties: { path: { type: "string" } } },
  kind: "write",
};

const toolCallSse = () =>
  [
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_1",
                type: "function",
                function: { name: "write_note", arguments: '{"path":"Notes/a.md"}' },
              },
            ],
          },
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
  ]
    .map((c) => `data: ${JSON.stringify(c)}\n\n`)
    .join("") + "data: [DONE]\n\n";
const textSse = (t: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

type Gate = "ask" | "blocked";

describe("tool approvals in the chat view", () => {
  let fs: FakeFs;
  let gate: Gate;
  let requests: string[];
  let toolCalls: Record<string, unknown>[];
  let answers: { invocationId: string; allow: boolean; reason: string | null }[];
  let cancels: string[];
  let waiting: Map<string, (o: GateOutcome) => void>;

  beforeEach(() => {
    gate = "ask";
    requests = [];
    toolCalls = [];
    answers = [];
    cancels = [];
    waiting = new Map();
    fs = fakeFs(undefined, {
      settings: {
        providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }],
      },
      tools: [TOOL],
      extra: (cmd, a) => {
        switch (cmd) {
          case "provider_request": {
            requests.push(a.body as string);
            const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
            const body = requests.length === 1 ? toolCallSse() : textSse("All done.");
            setTimeout(() => {
              channel.onmessage({ type: "head", status: 200, headers: [] });
              channel.onmessage({ type: "chunk", data: body });
              channel.onmessage({ type: "end" });
            }, 0);
            return Promise.resolve(null);
          }
          case "tool_call": {
            const req = a.request as Record<string, unknown>;
            toolCalls.push(req);
            if (gate === "blocked")
              return { status: "blocked", reason: "Notes/a.md: outside the approved folders" };
            const id = req.invocationId as string;
            void emit("tool-approval-requested", {
              invocationId: id,
              chatKey: req.chatKey,
              tool: req.name,
              action: {
                kind: "write",
                summary: "Create Notes/a.md",
                details: "# A new note",
                targets: [{ libraryId: "lib-1", path: "Notes/a.md" }],
              },
            });
            return new Promise<GateOutcome>((resolve) => waiting.set(id, resolve));
          }
          case "answer_tool_approval": {
            answers.push(a as never);
            const done = waiting.get(a.invocationId as string);
            done?.(
              a.allow
                ? { status: "ok", result: "Created Notes/a.md" }
                : { status: "denied", reason: (a.reason as string) ?? "You chose Deny" },
            );
            return null;
          }
          case "provider_cancel":
            return null;
          case "cancel_tool_call":
            cancels.push(a.invocationId as string);
            waiting.get(a.invocationId as string)?.({ status: "cancelled" });
            return null;
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
    });
    fs.files.set("lib-1/tools.md", CHAT);
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    resetApprovals();
  });

  const send = async (text: string) => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/tools.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    await screen.findByLabelText("Provider");
    await user.type(box, `${text}{Enter}`);
    return user;
  };
  const toolPart = () =>
    (parseChat(fs.files.get("lib-1/tools.md")!).chat.body.messages.at(-1)!.parts ?? []).find(
      (p): p is ToolPart => p.type === "tool",
    );
  const finished = () =>
    waitFor(() =>
      expect(
        parseChat(fs.files.get("lib-1/tools.md")!).chat.body.messages.at(-1)?.meta?.status,
      ).not.toBe("streaming"),
    );

  it("asks with exactly what will happen, and runs only after Allow", async () => {
    const user = await send("Make a note");
    const prompt = await screen.findByRole("alertdialog", { name: "Approve tool call" });
    expect(within(prompt).getByText("Create Notes/a.md")).toBeTruthy();
    expect(within(prompt).getByRole("list", { name: "Files it touches" }).textContent).toContain(
      "Notes/a.md",
    );
    expect(within(prompt).getByLabelText("Details").textContent).toBe("# A new note");
    // The tools were offered, and the gate got the chat and its mode.
    expect(JSON.parse(requests[0]!).tools[0].function.name).toBe("write_note");
    expect(toolCalls[0]).toMatchObject({
      chatKey: "lib-1/tools.md",
      mode: "manual",
      name: "write_note",
      input: { path: "Notes/a.md" },
    });
    expect(toolPart()?.meta.status).toBe("pending");

    await user.click(within(prompt).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    await finished();
    expect(answers[0]).toMatchObject({ allow: true });
    expect(toolPart()).toMatchObject({ meta: { status: "ok" }, result: "Created Notes/a.md" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("denies with a reason the model is told", async () => {
    const user = await send("Make a note");
    const prompt = await screen.findByRole("alertdialog");
    await user.click(within(prompt).getByRole("button", { name: "Deny with a reason…" }));
    await user.type(within(prompt).getByRole("textbox"), "Not in that folder");
    await user.click(within(prompt).getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    await finished();
    expect(answers[0]).toEqual({
      invocationId: toolCalls[0]!.invocationId,
      allow: false,
      reason: "Not in that folder",
      remember: null,
    });
    expect(toolPart()?.meta).toMatchObject({ status: "denied", reason: "Not in that folder" });
    expect(requests[1]).toContain("Not in that folder");
  });

  it("shows no prompt for a call blocked by a hard limit", async () => {
    gate = "blocked";
    await send("Write outside");
    await waitFor(() => expect(requests).toHaveLength(2));
    await finished();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(toolPart()?.meta).toMatchObject({
      status: "blocked",
      reason: "Notes/a.md: outside the approved folders",
    });
  });

  it("cancels a waiting call when the reply is stopped", async () => {
    const user = await send("Make a note");
    await screen.findByRole("alertdialog");
    await user.click(screen.getByRole("button", { name: "Stop" }));
    await finished();
    expect(cancels).toEqual([toolCalls[0]!.invocationId]);
    expect(toolPart()?.meta.status).toBe("cancelled");
    expect(requests).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("doesn't show another chat's prompts", async () => {
    render(ChatView, { chatId: "lib-1/tools.md" });
    await screen.findByLabelText("Message");
    await new Promise((r) => setTimeout(r, 20));
    await emit("tool-approval-requested", {
      invocationId: "call-other",
      chatKey: "lib-1/other.md",
      tool: "write_note",
      action: { kind: "write", summary: "x", details: "", targets: [] },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
