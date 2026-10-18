// @vitest-environment jsdom
// Auto's fallback and the reviewer's verdicts in the chat (task 7.4b): every reviewed call shows
// and saves what the reviewer decided and why; a fallback outcome puts the chat in Manual with a
// notice; choosing Auto again tells Rust. Rust's gate is faked at the IPC boundary.
import { parseChat, type ToolPart } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetApprovals } from "../lib/approvals";
import type { GateOutcome } from "../lib/backend";
import { resetHeld } from "../lib/heldResults";
import { resetReviews } from "../lib/reviews";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Fallback"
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
Tidy my notes
`;

const TOOL = {
  name: "write_note",
  description: "Write a note",
  inputSchema: { type: "object", properties: { path: { type: "string" } } },
  kind: "write",
};
const sse = (chunks: unknown[]) =>
  chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
const callSse = () =>
  sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "c1",
                type: "function",
                function: { name: "write_note", arguments: '{"path":"a.md"}' },
              },
            ],
          },
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
  ]);
const textSse = (t: string) =>
  sse([{ choices: [{ delta: { content: t }, finish_reason: "stop" }] }]);

describe("Auto's verdicts and fallback in the chat view", () => {
  let fs: FakeFs;
  let outcome: GateOutcome;
  let requests: number;
  let resumed: string[];

  beforeEach(() => {
    requests = 0;
    resumed = [];
    fs = fakeFs(undefined, {
      settings: {
        providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }],
        reviewer: null,
      },
      tools: [TOOL],
      resumeAuto: (key) => {
        resumed.push(key);
        return false;
      },
      extra: (cmd, a) => {
        switch (cmd) {
          case "provider_request": {
            requests++;
            const body = requests === 1 ? callSse() : textSse("OK.");
            const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
            setTimeout(() => {
              channel.onmessage({ type: "head", status: 200, headers: [] });
              channel.onmessage({ type: "chunk", data: body });
              channel.onmessage({ type: "end" });
            }, 0);
            return Promise.resolve(null);
          }
          case "tool_call":
            return outcome;
          case "provider_cancel":
          case "cancel_tool_call":
            return null;
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
    });
    fs.files.set("lib-1/fb.md", CHAT);
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    resetApprovals();
    resetReviews();
    resetHeld();
  });

  const sendInAuto = async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/fb.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    const select = (await screen.findByLabelText("Permission mode")) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    await user.selectOptions(select, "auto");
    await waitFor(() => expect(select.value).toBe("auto"));
    await user.type(box, "Go{Enter}");
    return { user, select };
  };
  const file = () => parseChat(fs.files.get("lib-1/fb.md")!).chat;
  const toolPart = () =>
    (file().body.messages.at(-1)!.parts ?? []).find((p): p is ToolPart => p.type === "tool");
  const finished = () =>
    waitFor(() => expect(file().body.messages.at(-1)?.meta?.status).not.toBe("streaming"));

  it("tells Rust when Auto is chosen", async () => {
    outcome = { status: "ok", result: "done" };
    await sendInAuto();
    await finished();
    expect(resumed).toEqual(["lib-1/fb.md"]);
  });

  it("shows and saves the reviewer's verdict on an allowed call", async () => {
    outcome = {
      status: "ok",
      result: "Created a.md",
      review: { decision: "allow", reason: "The user asked to tidy notes" },
    };
    await sendInAuto();
    await finished();
    expect(toolPart()!.meta.review).toEqual({
      decision: "allow",
      reason: "The user asked to tidy notes",
    });
    expect((await screen.findByText("Auto reviewer: allowed")).getAttribute("title")).toBe(
      "The user asked to tidy notes",
    );
    expect(screen.getByLabelText("Reviewer's reason").textContent).toContain(
      "Auto's reviewer allowed: The user asked to tidy notes",
    );
  });

  it("switches to Manual and says why when a denial makes the chat fall back", async () => {
    outcome = {
      status: "denied",
      reason: "The reviewer said no: Not asked for",
      review: { decision: "deny", reason: "Not asked for" },
      fallback: true,
    };
    const { select } = await sendInAuto();
    await finished();
    await waitFor(() => expect(select.value).toBe("manual"));
    expect(await screen.findByText(/denied 3 calls in a row \(or 20 this session\)/)).toBeTruthy();
    await waitFor(() => expect(file().frontmatter.fields.permissionMode).toBe("manual"));
    expect(toolPart()!.meta).toMatchObject({
      status: "denied",
      review: { decision: "deny", reason: "Not asked for" },
    });
    // The denial's reason is shown once, not twice.
    expect(screen.getAllByText(/Not asked for/)).toHaveLength(1);
  });

  it("stays in Auto after a denial that doesn't fall back", async () => {
    outcome = {
      status: "denied",
      reason: "The reviewer said no: Not asked for",
      review: { decision: "deny", reason: "Not asked for" },
    };
    const { select } = await sendInAuto();
    await finished();
    expect(select.value).toBe("auto");
    expect(screen.queryByText(/back in Manual/)).toBeNull();
  });
});
