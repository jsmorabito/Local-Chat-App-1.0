// @vitest-environment jsdom
// The permission mode is kept in the chat file and restored on open (task 5.6).
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { resetApprovals } from "../lib/approvals";
import { DEFAULT_SETTINGS } from "../lib/backend";
import { buildBranch } from "../lib/branches";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const file = (modeLine: string) => `---
type: Chat
title: "Stored"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: ""
provider: ""
tags:
  - llm-chats
chat-format: 1
id: "11111111-2222-4333-8444-555555555555"
${modeLine}---

## User

<!-- chat:msg {"id":"m_00000001"} -->
Hello
`;

describe("the permission mode in the chat file", () => {
  let fs: FakeFs;
  let confirmed: Set<string>;

  function setup(defaultPermissionMode = "manual", quickPermissionMode: string | null = null) {
    confirmed = new Set();
    fs = fakeFs(undefined, {
      settings: {
        providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }],
        defaultPermissionMode: defaultPermissionMode as "manual",
        voice: { ...DEFAULT_SETTINGS.voice, quickPermissionMode: quickPermissionMode as "auto" },
      },
      extra: (cmd, a) => {
        switch (cmd) {
          case "enable_bypass":
            confirmed.add(a.chatKey as string);
            return true;
          case "disable_bypass":
            confirmed.delete(a.chatKey as string);
            return null;
          case "bypass_enabled":
            return confirmed.has(a.chatKey as string);
          case "provider_request": {
            const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
            setTimeout(() => {
              channel.onmessage({ type: "head", status: 200, headers: [] });
              channel.onmessage({
                type: "chunk",
                data: `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
              });
              channel.onmessage({ type: "end" });
            }, 0);
            return Promise.resolve(null);
          }
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
    });
  }
  afterEach(() => {
    cleanup();
    clearMocks();
    resetApprovals();
  });

  const modeSelect = async () => {
    const select = (await screen.findByLabelText("Permission mode")) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    return select;
  };
  const stored = (key = "lib-1/stored.md") =>
    parseChat(fs.files.get(key)!).chat.frontmatter.fields.permissionMode;

  it("saves a changed mode and restores it when the chat opens again", async () => {
    setup();
    fs.files.set("lib-1/stored.md", file('permission-mode: "manual"\n'));
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/stored.md" });
    const select = await modeSelect();
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    await user.selectOptions(select, "accept-edits");
    await waitFor(() => expect(stored()).toBe("accept-edits"));
    cleanup();

    render(ChatView, { chatId: "lib-1/stored.md" });
    const again = await modeSelect();
    await waitFor(() => expect(again.value).toBe("accept-edits"));
  });

  it("opens a chat without the field in Manual and doesn't rewrite it just for opening", async () => {
    setup();
    fs.files.set("lib-1/stored.md", file(""));
    const before = fs.files.get("lib-1/stored.md");
    render(ChatView, { chatId: "lib-1/stored.md" });
    const select = await modeSelect();
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Hello"));
    expect(select.value).toBe("manual");
    await new Promise((r) => setTimeout(r, 30));
    expect(fs.files.get("lib-1/stored.md")).toBe(before);
    expect(fs.calls.some((c) => c.cmd === "write_chat")).toBe(false);
  });

  it("stores Bypass as a request only (a new session opens it as Manual)", async () => {
    setup();
    fs.files.set("lib-1/stored.md", file('permission-mode: "manual"\n'));
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/stored.md" });
    await user.selectOptions(await modeSelect(), "bypass");
    await waitFor(() => expect(stored()).toBe("bypass"));
    cleanup();
    confirmed.clear(); // as after a restart
    render(ChatView, { chatId: "lib-1/stored.md" });
    const select = await modeSelect();
    expect(await screen.findByText(/This chat was set to Bypass/)).toBeTruthy();
    expect(select.value).toBe("manual");
  });

  it("starts new chats in the default mode from Settings and writes it into the new file", async () => {
    setup("plan");
    const user = userEvent.setup();
    render(ChatView, {});
    const select = await modeSelect();
    await waitFor(() => expect(select.value).toBe("plan"));
    await user.type(screen.getByLabelText("Message"), "Plan a trip{Enter}");
    await waitFor(() =>
      expect([...fs.files.keys()].some((k) => k.startsWith("lib-1/plan-a-trip"))).toBe(true),
    );
    const key = [...fs.files.keys()].find((k) => k.startsWith("lib-1/plan-a-trip"))!;
    expect(stored(key)).toBe("plan");
  });

  it("starts new chats in Auto when that is the default, and a file for it says Manual", async () => {
    setup("auto");
    const user = userEvent.setup();
    render(ChatView, {});
    const select = await modeSelect();
    await waitFor(() => expect(select.value).toBe("auto"));
    await user.type(screen.getByLabelText("Message"), "Book a flight{Enter}");
    await waitFor(() =>
      expect([...fs.files.keys()].some((k) => k.startsWith("lib-1/book-a-flight"))).toBe(true),
    );
    const key = [...fs.files.keys()].find((k) => k.startsWith("lib-1/book-a-flight"))!;
    expect(stored(key)).toBe("manual");
    expect(select.value).toBe("auto");
  });

  it("starts quick chats in their own mode, and other chats are unaffected", async () => {
    setup("manual", "auto");
    render(ChatView, { quick: true });
    // The floating window's chat keeps its settings behind the gear in the message box.
    await userEvent.click(await screen.findByRole("button", { name: "Chat settings" }));
    await waitFor(async () => expect((await modeSelect()).value).toBe("auto"));
    cleanup();
    render(ChatView, {});
    await waitFor(async () => expect((await modeSelect()).value).toBe("manual"));
  });

  it("starts new chats in Manual by default", async () => {
    setup();
    render(ChatView, {});
    expect((await modeSelect()).value).toBe("manual");
  });

  it("keeps the mode in branches", () => {
    const parent = parseChat(
      file('permission-mode: "accept-edits"\n') +
        '\n## Assistant\n\n<!-- chat:msg {"id":"m_00000002"} -->\nHi\n',
    ).chat;
    const branch = buildBranch(parent, { kind: "regenerate", messageId: "m_00000002" });
    expect(branch.frontmatter.fields.permissionMode).toBe("accept-edits");
  });
});
