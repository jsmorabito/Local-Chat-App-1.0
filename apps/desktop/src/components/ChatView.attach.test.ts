// @vitest-environment jsdom
// Attachments in the chat view (task 4.3b): attach, paste, remove, send, and what the model gets.
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AttachmentInfo } from "../lib/backend";
import { getDraft } from "../lib/drafts";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const ID = "11111111-2222-4333-8444-555555555555";
const CHAT = `---
type: Chat
title: "Files"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: ""
provider: ""
tags:
  - llm-chats
chat-format: 1
id: "${ID}"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_00000001","time":"2026-10-16T09:00:00.000Z"} -->
Hello
`;

const PNG_B64 = "iVBORw0KGgo=";
const sse = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

describe("attachments in the chat view", () => {
  let fs: FakeFs;
  let picks: AttachmentInfo[][];
  let bodies: string[];
  let removed: string[];

  beforeEach(() => {
    picks = [];
    bodies = [];
    removed = [];
    fs = fakeFs(undefined, {
      settings: {
        providers: [
          { id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" },
          { id: "p-2", label: "Local", preset: "ollama", defaultModel: "llama3.3" },
        ],
      },
      extra: (cmd, a) => {
        switch (cmd) {
          case "choose_attachments":
            return picks.shift() ?? [];
          case "add_pasted_attachment":
            return {
              name: a.name,
              type: "image/png",
              size: 8,
              link: `attachments/${a.chatId as string}/${a.name as string}`,
            };
          case "remove_attachment":
            removed.push(a.link as string);
            return ".trash/x";
          case "read_attachment":
            return { type: "image/png", size: 8, base64: PNG_B64 };
          case "provider_request": {
            bodies.push(a.body as string);
            const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
            setTimeout(() => {
              channel.onmessage({ type: "head", status: 200, headers: [] });
              channel.onmessage({ type: "chunk", data: sse("Seen it") });
              channel.onmessage({ type: "end" });
            }, 0);
            return Promise.resolve(null);
          }
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
    });
    fs.files.set("lib-1/files.md", CHAT);
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const ready = async () => {
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    return box;
  };
  const photo = (name = "photo.png"): AttachmentInfo => ({
    name,
    type: "image/png",
    size: 48213,
    link: `attachments/${ID}/${name}`,
  });
  /** Wait until the reply has finished, so no stream outlives the test. */
  const replyDone = async () => {
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());
    await waitFor(() =>
      expect(
        parseChat(fs.files.get("lib-1/files.md")!).chat.body.messages.at(-1)?.meta?.status,
      ).toBe("complete"),
    );
  };
  const lastUser = () =>
    parseChat(fs.files.get("lib-1/files.md")!)
      .chat.body.messages.filter((m) => m.role === "user")
      .at(-1)!;

  it("attaches, removes and sends files, writing the callout and sending the image", async () => {
    const user = userEvent.setup();
    picks = [[photo("wrong.png")], [photo()]];
    render(ChatView, { chatId: "lib-1/files.md" });
    const box = await ready();

    await user.click(screen.getByRole("button", { name: "Attach files" }));
    expect(await screen.findByText("wrong.png")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove wrong.png" }));
    expect(removed).toEqual([`attachments/${ID}/wrong.png`]);
    expect(screen.queryByText("wrong.png")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Attach files" }));
    expect(await screen.findByText("47 KB")).toBeTruthy();
    const attachCall = fs.calls.find((c) => c.cmd === "choose_attachments")!;
    expect(attachCall.args).toEqual({ library: "lib-1", chatPath: "files.md", chatId: ID });

    await user.type(box, "What is this?{Enter}");
    await waitFor(() => expect(bodies).toHaveLength(1));
    const message = lastUser();
    expect(message.parts).toEqual([
      { type: "text", text: "What is this?" },
      {
        type: "attachments",
        items: [
          {
            meta: { name: "photo.png", type: "image/png", size: 48213 },
            label: "photo.png",
            href: `attachments/${ID}/photo.png`,
            embed: true,
          },
        ],
      },
    ]);
    // The model gets the text and the image, not the callout.
    expect(bodies[0]).toContain(`data:image/png;base64,${PNG_B64}`);
    expect(bodies[0]).not.toContain("[!attachment]");
    // The chip list is cleared, and the message shows its file.
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
    expect(screen.getByRole("list", { name: "Attached files" }).textContent).toContain("photo.png");
    await replyDone();
  });

  it("tells you when the chosen model can't see the image", async () => {
    const user = userEvent.setup();
    picks = [[photo()]];
    render(ChatView, { chatId: "lib-1/files.md" });
    const box = await ready();
    await user.selectOptions(await screen.findByLabelText("Provider"), "p-2");
    await user.click(screen.getByRole("button", { name: "Attach files" }));
    await screen.findByText("photo.png");
    await user.type(box, "Describe it{Enter}");
    expect(
      await screen.findByText(/llama3.3 can't take images, so “photo.png” wasn't sent/),
    ).toBeTruthy();
    // A local server is also asked which models it has (a request with no body); that isn't a
    // message, so only requests that carry one count.
    const sent = () => bodies.filter((b) => b !== null);
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).not.toContain("base64");
    await replyDone();
  });

  it("stores pasted images", async () => {
    render(ChatView, { chatId: "lib-1/files.md" });
    const box = await ready();
    const file = new File([Uint8Array.from(atob(PNG_B64), (c) => c.charCodeAt(0))], "", {
      type: "image/png",
    });
    await fireEvent.paste(box, { clipboardData: { files: [file] } });
    expect(await screen.findByText("pasted-image.png")).toBeTruthy();
    const call = fs.calls.find((c) => c.cmd === "add_pasted_attachment")!;
    expect(call.args).toMatchObject({ chatPath: "files.md", chatId: ID, base64: PNG_B64 });
  });

  it("gives a new chat its file when you attach, keeping what you typed", async () => {
    const user = userEvent.setup();
    render(ChatView, {});
    const box = await ready();
    await user.type(box, "Draft text");
    picks = [[]];
    await user.click(screen.getByRole("button", { name: "Attach files" }));
    await waitFor(() => expect(location.hash).toMatch(/^#\/chat\/lib-1%2F/));
    const key = decodeURIComponent(location.hash.replace(/^#\/chat\//, ""));
    expect(fs.files.has(key)).toBe(true);
    expect(getDraft(key).text).toBe("Draft text");
  });
});
