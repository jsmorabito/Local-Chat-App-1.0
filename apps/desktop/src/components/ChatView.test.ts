// @vitest-environment jsdom
import { parseChat } from "@local-chat/chat-format";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/backend";
import ChatView from "./ChatView.svelte";

const CHAT = `---
type: Chat
title: "Saturn V stages"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: "gpt-4.1"
provider: "openai"
tags:
  - llm-chats
chat-format: 1
id: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_a1b2c3d4","time":"2026-10-16T09:00:00.000Z"} -->
How many stages?

## Assistant

<!-- chat:msg {"id":"m_e5f6g7h8","time":"2026-10-16T09:00:04.000Z","model":"gpt-4.1","provider":"openai"} -->
Three.
`;

describe("chat view", () => {
  let files: Map<string, string>;
  let signedIn = false;
  let calls: { cmd: string; args: Record<string, unknown> }[];
  const libraries = [
    { id: "lib-1", label: "App Chats", path: "/x/App Chats" },
    { id: "lib-2", label: "Dev Vault", path: "/x/Dev Vault" },
  ];

  beforeEach(() => {
    window.location.hash = "";
    files = new Map([["lib-1/saturn.md", CHAT]]);
    calls = [];
    signedIn = false;
    const k = (lib: unknown, path: unknown) => `${lib}/${path}`;
    mockIPC(
      (cmd, raw) => {
        const a = (raw ?? {}) as Record<string, string | boolean | null>;
        calls.push({ cmd, args: a });
        switch (cmd) {
          case "get_settings":
            return { settings: { ...DEFAULT_SETTINGS, libraries }, warnings: [] };
          case "read_chat": {
            const text = files.get(k(a.library, a.path));
            if (text === undefined) throw new Error("No such file");
            return { text, modifiedMs: 1, version: "v1" };
          }
          case "write_chat":
            files.set(k(a.library, a.path), a.text as string);
            return { status: "written", version: "v2", modifiedMs: 2 };
          case "create_chat": {
            const path = `${a.slug}.md`;
            files.set(k(a.library, path), a.text as string);
            return path;
          }
          case "rename_chat": {
            const text = files.get(k(a.library, a.path))!;
            files.delete(k(a.library, a.path));
            files.set(k(a.library, `${a.slug}.md`), text);
            return `${a.slug}.md`;
          }
          case "move_chat": {
            const text = files.get(k(a.fromLibrary, a.path))!;
            files.delete(k(a.fromLibrary, a.path));
            files.set(k(a.toLibrary, a.path), text);
            return a.path;
          }
          case "list_chats":
            return {
              problems: [],
              chats: [...files].map(([key, text]) => {
                const [libraryId, ...rest] = key.split("/");
                return {
                  libraryId,
                  libraryLabel: "",
                  path: rest.join("/"),
                  frontmatter: text.split("---\n")[1] ?? "",
                  modifiedMs: 1,
                };
              }),
            };
          case "claude_code_sign_in":
            return signedIn;
          case "trash_chat":
            files.delete(k(a.library, a.path));
            return ".trash/x.md";
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
      { shouldMockEvents: true },
    );
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  it("creates the chat file on the first message and goes to it", async () => {
    const user = userEvent.setup();
    render(ChatView, {});
    await user.type(
      await screen.findByRole("textbox", { name: "Message" }),
      "What is specific impulse?{Enter}",
    );
    await waitFor(() =>
      expect(window.location.hash).toBe(
        "#/chat/" + encodeURIComponent("lib-1/what-is-specific-impulse.md"),
      ),
    );
    const { chat } = parseChat(files.get("lib-1/what-is-specific-impulse.md")!);
    expect(chat.body.messages.map((m) => m.text)).toEqual(["What is specific impulse?"]);
    expect(chat.frontmatter.fields.permissionMode).toBe("manual");
  });

  it("opens a saved chat, shows its messages and appends to the file", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/saturn.md" });
    expect(
      ((await screen.findByRole("textbox", { name: "Chat title" })) as HTMLInputElement).value,
    ).toBe("Saturn V stages");
    const log = screen.getByRole("log");
    await waitFor(() => expect(log.textContent).toContain("How many stages?"));
    expect(log.textContent).toContain("Three.");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "And the fuel?{Enter}");
    await waitFor(() => expect(log.textContent).toContain("And the fuel?"));
    const saved = files.get("lib-1/saturn.md")!;
    expect(parseChat(saved).chat.body.messages).toHaveLength(3);
    // The untouched part of the file is byte-identical.
    expect(saved).toContain(CHAT.slice(CHAT.indexOf("## User"), CHAT.indexOf("Three.") + 6));
  });

  it("offers to sign in to Claude Code when the reply failed for that", async () => {
    const user = userEvent.setup();
    const failed = CHAT.replace(
      '"model":"gpt-4.1","provider":"openai"} -->\nThree.',
      '"model":"gpt-4.1","provider":"openai","status":"error","error":"Claude Code needs you to sign in. (Failed to authenticate. API Error: 401)"} -->\n',
    );
    files.set("lib-1/saturn.md", failed);
    render(ChatView, { chatId: "lib-1/saturn.md" });
    const button = await screen.findByRole("button", { name: "Sign in and try again" });
    const log = screen.getByRole("log");
    // The message is shown once, without the raw detail.
    expect(log.textContent?.match(/needs you to sign in/g)).toHaveLength(1);
    expect(log.textContent).not.toContain("API Error");
    await user.click(button);
    await waitFor(() => expect(log.textContent).toContain("Sign in didn't finish"));
    expect(calls.some((c) => c.cmd === "claude_code_sign_in")).toBe(true);
  });

  it("keeps the failed reply and its button when signing in worked but no model is chosen", async () => {
    const user = userEvent.setup();
    files.set(
      "lib-1/saturn.md",
      CHAT.replace(
        '"model":"gpt-4.1","provider":"openai"} -->\nThree.',
        '"model":"gpt-4.1","provider":"openai","status":"error","error":"Claude Code needs you to sign in. (x)"} -->\n',
      ),
    );
    signedIn = true;
    render(ChatView, { chatId: "lib-1/saturn.md" });
    await user.click(await screen.findByRole("button", { name: "Sign in and try again" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "claude_code_sign_in")).toBe(true));
    // No provider is set up here, so the reply can't start; the chat file is not changed.
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Sign in and try again" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    expect(calls.some((c) => c.cmd === "write_chat")).toBe(false);
  });

  it("renames from the title field", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/saturn.md" });
    const titleBox = await screen.findByRole("textbox", { name: "Chat title" });
    await waitFor(() => expect((titleBox as HTMLInputElement).value).toBe("Saturn V stages"));
    await user.clear(titleBox);
    await user.type(titleBox, "Rocket stages{Enter}");
    await waitFor(() =>
      expect(window.location.hash).toBe("#/chat/" + encodeURIComponent("lib-1/rocket-stages.md")),
    );
    expect(parseChat(files.get("lib-1/rocket-stages.md")!).chat.frontmatter.fields.title).toBe(
      "Rocket stages",
    );
  });

  it("moves to another library", async () => {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/saturn.md" });
    // Move to is a submenu of the chat's "⋯" menu.
    expect(screen.queryByRole("combobox", { name: "Move to library" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Chat actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Move to" }));
    await user.click(
      within(screen.getByRole("menu", { name: "Move to library" })).getByRole("menuitem", {
        name: "Dev Vault",
      }),
    );
    await waitFor(() =>
      expect(window.location.hash).toBe("#/chat/" + encodeURIComponent("lib-2/saturn.md")),
    );
    expect(calls.find((c) => c.cmd === "move_chat")?.args).toMatchObject({
      toLibrary: "lib-2",
      chatId: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07",
    });
  });

  it("asks before deleting, and moves the chat to the trash when confirmed", async () => {
    const user = userEvent.setup();
    const confirm = vi
      .spyOn(window, "confirm")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    render(ChatView, { chatId: "lib-1/saturn.md" });
    // Delete is in the chat's "⋯" menu, which closes after each choice.
    const deleteChat = async () => {
      await user.click(await screen.findByRole("button", { name: "Chat actions" }));
      await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    };
    await deleteChat();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(".trash"));
    expect(calls.some((c) => c.cmd === "trash_chat")).toBe(false);
    await deleteChat();
    await waitFor(() => expect(files.has("lib-1/saturn.md")).toBe(false));
    expect(calls.find((c) => c.cmd === "trash_chat")?.args).toMatchObject({
      includeAttachments: true,
    });
    expect(window.location.hash).toBe("#/");
  });

  it("keeps attachments when another branch of the thread uses them", async () => {
    const user = userEvent.setup();
    files.set(
      "lib-1/saturn-branch-2.md",
      CHAT.replace(
        'id: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07"',
        'id: "9e8d7c6b-5a49-4382-9170-6f5e4d3c2b1a"',
      ).replace(
        'permission-mode: "manual"\n',
        'permission-mode: "manual"\nbranch:\n  root: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07"\n  parent: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07"\n  at: "m_a1b2c3d4"\n',
      ),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(ChatView, { chatId: "lib-1/saturn.md" });
    await user.click(await screen.findByRole("button", { name: "Chat actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "trash_chat")).toBe(true));
    expect(calls.find((c) => c.cmd === "trash_chat")?.args).toMatchObject({
      includeAttachments: false,
    });
  });

  it("shows a chat from a newer format read-only", async () => {
    files.set("lib-1/future.md", CHAT.replace("chat-format: 1", "chat-format: 2"));
    render(ChatView, { chatId: "lib-1/future.md" });
    expect(await screen.findByText(/newer version of the format/)).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).disabled).toBe(
      true,
    );
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("explains when a chat can't be opened", async () => {
    render(ChatView, { chatId: "lib-1/missing.md" });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Couldn't open this chat");
  });
});
