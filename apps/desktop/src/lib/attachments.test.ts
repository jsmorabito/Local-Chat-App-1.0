// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { addPastedAttachment, chooseAttachments, readAttachment } from "./backend";

describe("attachment commands", () => {
  afterEach(() => clearMocks());

  it("sends the chat's location and never a source path", async () => {
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "read_attachment") return { type: "image/png", size: 3, base64: "AAAA" };
      if (cmd === "add_pasted_attachment")
        return { name: "p.png", type: "image/png", size: 3, link: "attachments/c/p.png" };
      return [];
    });
    await chooseAttachments("lib-1", "LLM Chats/a.md", "c");
    await addPastedAttachment("lib-1", "LLM Chats/a.md", "c", "p.png", "AAAA");
    expect(await readAttachment("lib-1", "LLM Chats/a.md", "c", "attachments/c/p.png")).toEqual({
      type: "image/png",
      size: 3,
      base64: "AAAA",
    });
    expect(calls).toEqual([
      {
        cmd: "choose_attachments",
        args: { library: "lib-1", chatPath: "LLM Chats/a.md", chatId: "c" },
      },
      {
        cmd: "add_pasted_attachment",
        args: {
          library: "lib-1",
          chatPath: "LLM Chats/a.md",
          chatId: "c",
          name: "p.png",
          base64: "AAAA",
        },
      },
      {
        cmd: "read_attachment",
        args: {
          library: "lib-1",
          chatPath: "LLM Chats/a.md",
          chatId: "c",
          link: "attachments/c/p.png",
        },
      },
    ]);
  });

  it("refuses outside the desktop app", async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    await expect(chooseAttachments("l", "a.md", "c")).rejects.toThrow(/desktop app/);
    await expect(readAttachment("l", "a.md", "c", "attachments/c/x")).rejects.toThrow(
      /desktop app/,
    );
  });
});
