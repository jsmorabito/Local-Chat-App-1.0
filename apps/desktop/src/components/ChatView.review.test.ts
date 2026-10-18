// @vitest-environment jsdom
// Auto's reviewer in the chat (task 7.2c): Rust holds a call for review, the app runs the
// reviewer model picked in Settings and answers; ask falls through to the prompt with the
// reviewer's reason. Rust's gate and both models are faked at the IPC boundary.
import { parseChat, type ToolPart } from "@local-chat/chat-format";
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetApprovals } from "../lib/approvals";
import type { GateOutcome } from "../lib/backend";
import { REVIEWER_SYSTEM } from "../lib/reviewer";
import { resetReviews } from "../lib/reviews";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Auto"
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
Please keep my notes tidy
`;

const TOOL = {
  name: "write_note",
  description: "Write a note",
  inputSchema: { type: "object", properties: { path: { type: "string" } } },
  kind: "write",
};
const ACTION = {
  kind: "write",
  summary: "Create Notes/a.md",
  details: "# A new note",
  targets: [{ libraryId: "lib-1", path: "Notes/a.md" }],
};

const sse = (chunks: unknown[]) =>
  chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
const toolCallSse = () =>
  sse([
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
  ]);
const textSse = (t: string) =>
  sse([{ choices: [{ delta: { content: t }, finish_reason: "stop" }] }]);

describe("Auto's reviewer in the chat view", () => {
  let fs: FakeFs;
  let reviewerReply: string;
  let mainRequests: string[];
  let reviewerRequests: { providerId: string; body: string }[];
  let reviewAnswers: Record<string, unknown>[];
  let approvalAnswers: Record<string, unknown>[];
  let waiting: Map<string, (o: GateOutcome) => void>;
  let reviewer: { providerId: string; model: string } | null;
  let screenRequests = 0;

  const setup = () => {
    fs = fakeFs(undefined, {
      settings: {
        providers: [
          { id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" },
          { id: "p-2", label: "Checker", preset: "openai", defaultModel: "small-1" },
        ],
        reviewer,
      },
      tools: [TOOL],
      extra: (cmd, a) => {
        switch (cmd) {
          case "provider_request": {
            const body = a.body as string;
            const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
            let reply: string;
            if (body.includes("for prompt injection")) {
              // Auto also screens the tool result (task 7.3); this one is clean.
              screenRequests++;
              reply = textSse('{"injection":false,"reason":"A tool status"}');
            } else if (body.includes("You review actions")) {
              reviewerRequests.push({ providerId: a.providerId as string, body });
              reply = textSse(reviewerReply);
            } else {
              mainRequests.push(body);
              reply = mainRequests.length === 1 ? toolCallSse() : textSse("All done.");
            }
            setTimeout(() => {
              channel.onmessage({ type: "head", status: 200, headers: [] });
              channel.onmessage({ type: "chunk", data: reply });
              channel.onmessage({ type: "end" });
            }, 0);
            return Promise.resolve(null);
          }
          case "tool_call": {
            const req = a.request as Record<string, unknown>;
            const id = req.invocationId as string;
            // Rust's gate in Auto: a write needs review.
            void emit("tool-review-requested", {
              invocationId: id,
              chatKey: req.chatKey,
              tool: req.name,
              action: ACTION,
              why: "It changes files",
            });
            return new Promise<GateOutcome>((resolve) => waiting.set(id, resolve));
          }
          case "answer_tool_review": {
            reviewAnswers.push(a as never);
            const id = a.invocationId as string;
            if (a.decision === "allow") waiting.get(id)?.({ status: "ok", result: "Created" });
            else if (a.decision === "deny")
              waiting.get(id)?.({
                status: "denied",
                reason: `The reviewer said no: ${a.reason as string}`,
              });
            else
              void emit("tool-approval-requested", {
                invocationId: id,
                chatKey: "lib-1/auto.md",
                tool: "write_note",
                action: ACTION,
                reviewReason: a.reason,
              });
            return null;
          }
          case "answer_tool_approval": {
            approvalAnswers.push(a as never);
            waiting.get(a.invocationId as string)?.(
              a.allow
                ? { status: "ok", result: "Created" }
                : { status: "denied", reason: "You chose Deny" },
            );
            return null;
          }
          case "provider_cancel":
          case "cancel_tool_call":
            return null;
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
    });
    fs.files.set("lib-1/auto.md", CHAT);
  };

  beforeEach(() => {
    reviewerReply = '{"decision":"allow","reason":"The user asked for tidy notes"}';
    mainRequests = [];
    reviewerRequests = [];
    reviewAnswers = [];
    approvalAnswers = [];
    waiting = new Map();
    reviewer = { providerId: "p-2", model: "small-1" };
    screenRequests = 0;
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    resetApprovals();
    resetReviews();
  });

  const sendInAuto = async (text: string) => {
    setup();
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/auto.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    const select = (await screen.findByLabelText("Permission mode")) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    await user.selectOptions(select, "auto");
    await waitFor(() => expect(select.value).toBe("auto"));
    await user.type(box, `${text}{Enter}`);
    return user;
  };
  const toolPart = () =>
    (parseChat(fs.files.get("lib-1/auto.md")!).chat.body.messages.at(-1)!.parts ?? []).find(
      (p): p is ToolPart => p.type === "tool",
    );
  const finished = () =>
    waitFor(() =>
      expect(
        parseChat(fs.files.get("lib-1/auto.md")!).chat.body.messages.at(-1)?.meta?.status,
      ).not.toBe("streaming"),
    );

  it("runs a call the reviewer allows, without a prompt", async () => {
    await sendInAuto("Tidy up");
    await waitFor(() => expect(mainRequests).toHaveLength(2));
    await finished();
    expect(reviewAnswers).toEqual([
      expect.objectContaining({ decision: "allow", reason: "The user asked for tidy notes" }),
    ]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(toolPart()?.meta.status).toBe("ok");
    // The picked reviewer model saw the conversation and the action, and no tools.
    expect(reviewerRequests).toHaveLength(1);
    expect(reviewerRequests[0]!.providerId).toBe("p-2");
    const sent = JSON.parse(reviewerRequests[0]!.body);
    expect(sent.model).toBe("small-1");
    expect(sent.tools).toBeUndefined();
    expect(sent.messages[0].content).toBe(REVIEWER_SYSTEM);
    const text = sent.messages[1].content as string;
    expect(text).toContain("Please keep my notes tidy");
    expect(text).toContain("Create Notes/a.md");
    expect(text).toContain("It changes files");
    expect(JSON.parse(mainRequests[0]!).tools[0].function.name).toBe("write_note");
    // The result was screened by the same model before the main model saw it.
    expect(screenRequests).toBe(1);
  });

  it("tells the model when the reviewer denies", async () => {
    reviewerReply = '{"decision":"deny","reason":"Nobody asked for that file"}';
    await sendInAuto("Tidy up");
    await waitFor(() => expect(mainRequests).toHaveLength(2));
    await finished();
    expect(toolPart()?.meta).toMatchObject({
      status: "denied",
      reason: "The reviewer said no: Nobody asked for that file",
    });
    expect(mainRequests[1]).toContain("Nobody asked for that file");
  });

  it("asks the user, with the reviewer's reason, when the answer is malformed", async () => {
    reviewerReply = "Sure, go ahead!";
    const user = await sendInAuto("Tidy up");
    const prompt = await screen.findByRole("alertdialog", { name: "Approve tool call" });
    expect(reviewAnswers[0]).toMatchObject({ decision: "ask" });
    expect(within(prompt).getByLabelText("Reviewer's note").textContent).toContain(
      "couldn't be read",
    );
    await user.click(within(prompt).getByRole("button", { name: "Allow" }));
    await finished();
    expect(approvalAnswers[0]).toMatchObject({ allow: true });
    expect(toolPart()?.meta.status).toBe("ok");
  });

  it("asks without calling any model when no reviewer is picked", async () => {
    reviewer = null;
    await sendInAuto("Tidy up");
    const prompt = await screen.findByRole("alertdialog");
    expect(reviewerRequests).toHaveLength(0);
    expect(reviewAnswers[0]).toMatchObject({ decision: "ask" });
    expect(within(prompt).getByLabelText("Reviewer's note").textContent).toContain(
      "No reviewer model is picked",
    );
  });
});
