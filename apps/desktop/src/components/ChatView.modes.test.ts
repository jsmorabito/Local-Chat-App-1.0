// @vitest-environment jsdom
// The permission mode selector (task 5.4b): shortcuts, Plan's approve step, and Bypass only
// after Rust's native confirmation. What each mode allows is tested in Rust (gate.rs).
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetApprovals } from "../lib/approvals";
import { autoChats, modeForShortcut, modeFromFile } from "../lib/modes";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const chatFile = (mode: string) => `---
type: Chat
title: "Modes"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: ""
provider: ""
tags:
  - llm-chats
chat-format: 1
id: "11111111-2222-4333-8444-555555555555"
permission-mode: "${mode}"
---

## User

<!-- chat:msg {"id":"m_00000001"} -->
Hello

## Assistant

<!-- chat:msg {"id":"m_00000002","status":"complete"} -->
Here is my plan: rename two notes.
`;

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
                function: { name: "edit_note", arguments: '{"path":"a.md","append":"x"}' },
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

describe("permission modes in the chat view", () => {
  let fs: FakeFs;
  let calls: { cmd: string; args: Record<string, unknown> }[];
  let confirmBypass: boolean;
  let confirmed: Set<string>;
  let replies: number;

  function setup(mode = "manual") {
    calls = [];
    confirmBypass = true;
    confirmed = new Set();
    replies = 0;
    fs = fakeFs(undefined, {
      settings: {
        providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }],
      },
      tools: [
        { name: "edit_note", description: "Edit", inputSchema: { type: "object" }, kind: "write" },
      ],
      extra: (cmd, a) => {
        calls.push({ cmd, args: a });
        switch (cmd) {
          case "enable_bypass":
            if (confirmBypass) confirmed.add(a.chatKey as string);
            return confirmBypass;
          case "disable_bypass":
            confirmed.delete(a.chatKey as string);
            return null;
          case "bypass_enabled":
            return confirmed.has(a.chatKey as string);
          case "tool_call":
            return { status: "ok", result: "done" };
          case "provider_cancel":
            return null;
          case "provider_request": {
            replies++;
            const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
            const body = replies % 2 === 1 ? toolCallSse() : textSse("Finished.");
            setTimeout(() => {
              channel.onmessage({ type: "head", status: 200, headers: [] });
              channel.onmessage({ type: "chunk", data: body });
              channel.onmessage({ type: "end" });
            }, 0);
            return Promise.resolve(null);
          }
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
    });
    fs.files.set("lib-1/modes.md", chatFile(mode));
  }
  beforeEach(() => setup());
  afterEach(() => {
    cleanup();
    clearMocks();
    resetApprovals();
  });

  const show = async () => {
    render(ChatView, { chatId: "lib-1/modes.md" });
    const select = (await screen.findByLabelText("Permission mode")) as HTMLSelectElement;
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    return { select, box };
  };
  const done = () =>
    waitFor(() => {
      const last = parseChat(fs.files.get("lib-1/modes.md")!).chat.body.messages.at(-1)!;
      expect(
        last.role === "assistant" &&
          last.meta?.status === "complete" &&
          last.text.includes("Finished"),
      ).toBe(true);
    });
  const sentModes = () =>
    calls
      .filter((c) => c.cmd === "tool_call")
      .map((c) => (c.args.request as { mode: string }).mode);

  it("starts in the chat's mode and switches with the dropdown and Alt+1…4", async () => {
    const user = userEvent.setup();
    const { select, box } = await show();
    expect(select.value).toBe("manual");
    await fireEvent.keyDown(window, { altKey: true, code: "Digit2", key: "™" });
    await waitFor(() => expect(select.value).toBe("accept-edits"));
    await user.type(box, "Go{Enter}");
    await done();
    expect(sentModes()).toEqual(["accept-edits"]);
    await waitFor(() => expect(select.disabled).toBe(false));
    await user.selectOptions(select, "manual");
    await waitFor(() => expect(select.value).toBe("manual"));
  });

  it("offers Approve plan in Plan mode, then continues in the earlier mode", async () => {
    const user = userEvent.setup();
    const { select } = await show();
    await fireEvent.keyDown(window, { altKey: true, code: "Digit2" });
    await fireEvent.keyDown(window, { altKey: true, code: "Digit3" });
    await waitFor(() => expect(select.value).toBe("plan"));
    await user.click(await screen.findByRole("button", { name: "Approve plan" }));
    await done();
    await waitFor(() => expect(select.value).toBe("accept-edits"));
    expect(sentModes()).toEqual(["accept-edits"]);
    const userTexts = parseChat(fs.files.get("lib-1/modes.md")!).chat.body.messages.filter(
      (m) => m.role === "user",
    );
    expect(userTexts.at(-1)!.text).toBe("The plan is approved. Go ahead and carry it out.");
  });

  it("turns Bypass on only after Rust's confirmation, shows it, and turns it off", async () => {
    const user = userEvent.setup();
    const { select, box } = await show();
    confirmBypass = false;
    await user.selectOptions(select, "bypass");
    await waitFor(() => expect(calls.some((c) => c.cmd === "enable_bypass")).toBe(true));
    expect(select.value).toBe("manual");
    expect(screen.queryByText(/Bypass is on/)).toBeNull();

    confirmBypass = true;
    await fireEvent.keyDown(window, { altKey: true, code: "Digit4" });
    expect(await screen.findByText(/Bypass is on/)).toBeTruthy();
    expect(select.value).toBe("bypass");
    await user.type(box, "Do it{Enter}");
    await done();
    expect(sentModes()).toEqual(["bypass"]);

    await user.click(screen.getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(select.value).toBe("manual"));
    expect(calls.filter((c) => c.cmd === "disable_bypass")).toHaveLength(1);
    expect(screen.queryByText(/Bypass is on/)).toBeNull();
  });

  it("doesn't trust a chat file that asks for Bypass", async () => {
    cleanup();
    setup("bypass");
    const { select } = await show();
    expect(await screen.findByText(/This chat was set to Bypass/)).toBeTruthy();
    expect(select.value).toBe("manual");
    expect(calls.some((c) => c.cmd === "enable_bypass")).toBe(false);
  });

  it("doesn't trust a chat file that asks for Auto", async () => {
    cleanup();
    setup("auto");
    const { select } = await show();
    expect(await screen.findByText(/This chat was set to Auto/)).toBeTruthy();
    expect(select.value).toBe("manual");
  });

  it("remembers Auto you chose yourself, past a restart, and follows a rename", async () => {
    cleanup();
    autoChats.clear();
    setup("manual");
    const user = userEvent.setup();
    const first = await show();
    await user.selectOptions(first.select, "auto");
    await waitFor(() =>
      expect(fs.files.get("lib-1/modes.md")).toContain('permission-mode: "auto"'),
    );
    cleanup();
    // A restart: the remembered choice is read back from the app's storage.
    expect(JSON.parse(localStorage.getItem("local-chat:auto-chats")!)).toEqual(["lib-1/modes.md"]);
    const again = await show();
    expect(again.select.value).toBe("auto");
    expect(screen.queryByText(/This chat was set to Auto/)).toBeNull();
    autoChats.follow("lib-1/modes.md", "lib-1/renamed.md");
    expect(autoChats.has("lib-1/renamed.md")).toBe(true);
    expect(autoChats.has("lib-1/modes.md")).toBe(false);
    autoChats.clear();
  });

  it("maps file values and shortcuts", () => {
    expect(modeFromFile("plan")).toBe("plan");
    expect(modeFromFile("auto")).toBe("manual");
    expect(modeFromFile(undefined)).toBe("manual");
    expect(modeForShortcut({ altKey: true, code: "Digit4" })).toBe("bypass");
    expect(modeForShortcut({ altKey: true, metaKey: true, code: "Digit1" })).toBeNull();
    expect(modeForShortcut({ altKey: false, code: "Digit1" })).toBeNull();
    expect(modeForShortcut({ altKey: true, code: "Digit5" })).toBe("auto");
    expect(modeForShortcut({ altKey: true, code: "Digit6" })).toBeNull();
  });
});
