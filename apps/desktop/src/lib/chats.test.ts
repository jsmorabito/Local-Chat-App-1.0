// @vitest-environment jsdom
import { parseChat } from "@local-chat/chat-format";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendUserMessage,
  createChatFile,
  deleteChatFile,
  keyOf,
  moveChatFile,
  newMessageId,
  openChatFile,
  refFromKey,
  renameChatFile,
  slugify,
  titleFromMessage,
} from "./chats";

describe("chat file helpers", () => {
  it("slugifies like the plugin", () => {
    expect(slugify("Saturn V: stages & engines!")).toBe("saturn-v-stages-engines");
    expect(slugify("  --Hello   World--  ")).toBe("hello-world");
    expect(slugify("✓✓✓")).toBe("untitled-chat");
    expect(slugify("a".repeat(100))).toHaveLength(80);
  });

  it("titles a chat from its first message", () => {
    expect(titleFromMessage("How many stages did the Saturn V rocket have in total?")).toBe(
      "How many stages did the Saturn V rocket",
    );
    expect(titleFromMessage("   ")).toBe("New chat");
  });

  it("makes message ids in the spec's format", () => {
    for (let i = 0; i < 50; i++) expect(newMessageId()).toMatch(/^m_[0-9a-z]{8}$/);
  });

  it("round-trips route keys, including paths with slashes", () => {
    const ref = { libraryId: "lib-1", path: "LLM Chats/a b.md" };
    expect(refFromKey(keyOf(ref))).toEqual(ref);
    expect(refFromKey("no-slash")).toBeNull();
    expect(refFromKey("/x.md")).toBeNull();
  });
});

describe("chat files through the backend (mocked IPC, in-memory files)", () => {
  let files: Map<string, string>;
  let calls: { cmd: string; args: Record<string, unknown> }[];

  beforeEach(() => {
    files = new Map();
    calls = [];
    const k = (lib: unknown, path: unknown) => `${lib}/${path}`;
    mockIPC(
      (cmd, raw) => {
        const args = (raw ?? {}) as Record<string, string | boolean | null>;
        calls.push({ cmd, args });
        switch (cmd) {
          case "create_chat": {
            let n = 1;
            const name = () =>
              `${args.folder ? args.folder + "/" : ""}${args.slug}${n === 1 ? "" : `-${n}`}.md`;
            while (files.has(k(args.library, name()))) n++;
            files.set(k(args.library, name()), args.text as string);
            return name();
          }
          case "read_chat":
            return { text: files.get(k(args.library, args.path)), modifiedMs: 5, version: "v5" };
          case "write_chat":
            files.set(k(args.library, args.path), args.text as string);
            return { status: "written", version: "v6", modifiedMs: 6 };
          case "rename_chat": {
            const text = files.get(k(args.library, args.path))!;
            files.delete(k(args.library, args.path));
            const path = `${args.slug}.md`;
            files.set(k(args.library, path), text);
            return path;
          }
          case "move_chat": {
            const text = files.get(k(args.fromLibrary, args.path))!;
            files.delete(k(args.fromLibrary, args.path));
            const path = (args.path as string).split("/").pop()!;
            files.set(k(args.toLibrary, path), text);
            return path;
          }
          case "trash_chat":
            files.delete(k(args.library, args.path));
            return `.trash/${args.path}`;
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
      { shouldMockEvents: true },
    );
  });

  afterEach(() => clearMocks());

  it("starts with the provider and model it was given", async () => {
    await createChatFile("lib-1", { firstMessage: "Hi", provider: "p-2", model: "qwen3.5:9b" });
    const { chat } = parseChat(files.get("lib-1/hi.md")!);
    expect(chat.frontmatter.fields).toMatchObject({ provider: "p-2", model: "qwen3.5:9b" });
  });

  it("creates a version 1 chat in Manual mode with the first message", async () => {
    const open = await createChatFile("lib-1", {
      firstMessage: "How many stages did the Saturn V have?",
    });
    expect(open.ref).toEqual({
      libraryId: "lib-1",
      path: "how-many-stages-did-the-saturn-v-have.md",
    });
    const { chat } = parseChat(files.get("lib-1/how-many-stages-did-the-saturn-v-have.md")!);
    expect(chat.version).toBe(1);
    expect(chat.frontmatter.fields).toMatchObject({
      type: "Chat",
      title: "How many stages did the Saturn V have?",
      permissionMode: "manual",
      tags: ["llm-chats"],
    });
    expect(chat.frontmatter.fields.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(chat.body.messages).toHaveLength(1);
    expect(chat.body.messages[0]).toMatchObject({
      role: "user",
      text: "How many stages did the Saturn V have?",
    });
  });

  it("opens, appends and saves, keeping the file valid", async () => {
    const created = await createChatFile("lib-1", { title: "Notes" });
    const open = await openChatFile(created.ref);
    expect(open.modifiedMs).toBe(5);
    const saved = await appendUserMessage(open, "first ## User line\n## User");
    expect(saved.modifiedMs).toBe(6);
    const reread = await openChatFile(created.ref);
    expect(reread.chat.body.messages.map((m) => m.text)).toEqual(["first ## User line\n## User"]);
    expect(reread.warnings).toEqual([]);
  });

  it("renames the title and the file together", async () => {
    const created = await createChatFile("lib-1", { title: "Old name" });
    const renamed = await renameChatFile(await openChatFile(created.ref), "  New name  ");
    expect(renamed.ref.path).toBe("new-name.md");
    expect(parseChat(files.get("lib-1/new-name.md")!).chat.frontmatter.fields.title).toBe(
      "New name",
    );
    await expect(renameChatFile(renamed, "  ")).rejects.toThrow(/title/);
  });

  it("moves with the chat id (for attachments) and deletes into the trash", async () => {
    const created = await createChatFile("lib-1", { title: "Trip" });
    const open = await openChatFile(created.ref);
    const moved = await moveChatFile(open, "lib-2");
    expect(moved.ref).toEqual({ libraryId: "lib-2", path: "trip.md" });
    expect(calls.find((c) => c.cmd === "move_chat")?.args).toMatchObject({
      fromLibrary: "lib-1",
      toLibrary: "lib-2",
      toFolder: "",
      chatId: open.chat.frontmatter.fields.id,
    });
    expect(await deleteChatFile(moved, true)).toBe(".trash/trip.md");
    expect(calls.find((c) => c.cmd === "trash_chat")?.args).toMatchObject({
      includeAttachments: false,
    });
    expect(files.size).toBe(0);
  });
});
