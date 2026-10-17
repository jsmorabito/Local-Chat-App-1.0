// @vitest-environment jsdom
// Branching (task 4.5a): branch files per chat-format.md §6.
import { parseChat, serializeChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pluginLoad } from "../../../../scripts/lib/plugin-parser";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import {
  branchPoints,
  branchSlug,
  buildBranch,
  createBranchFile,
  ensureIds,
  familySlug,
} from "./branches";
import { openChatFile } from "./chats";

const ROOT_ID = "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07";
const CHAT = `---
type: Chat
title: "Saturn V"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: "gpt-4.1"
provider: "p-1"
tags:
  - llm-chats
chat-format: 1
id: "${ROOT_ID}"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_00000001","time":"2026-10-16T09:00:00.000Z"} -->
How many stages?

## Assistant

<!-- chat:msg {"id":"m_00000002","time":"2026-10-16T09:00:04.000Z","model":"gpt-4.1","provider":"p-1"} -->
Three.

## User

<!-- chat:msg {"id":"m_00000003","time":"2026-10-16T09:01:00.000Z"} -->
Which was the biggest?

## Assistant

<!-- chat:msg {"id":"m_00000004","time":"2026-10-16T09:01:04.000Z","model":"gpt-4.1","provider":"p-1"} -->
The S-IC.
`;

const ids = (text: string) => parseChat(text).chat.body.messages.map((m) => m.meta?.id);

describe("building branches", () => {
  it("regenerates a reply: copies everything before it, with the same ids", () => {
    const parent = parseChat(CHAT).chat;
    const b = buildBranch(
      parent,
      { kind: "regenerate", messageId: "m_00000004" },
      "2026-10-17T00:00:00.000Z",
    );
    expect(b.body.messages.map((m) => m.meta?.id)).toEqual([
      "m_00000001",
      "m_00000002",
      "m_00000003",
    ]);
    expect(b.frontmatter.fields.branch).toEqual({
      root: ROOT_ID,
      parent: ROOT_ID,
      at: "m_00000003",
    });
    expect(b.frontmatter.fields.id).not.toBe(ROOT_ID);
    expect(b.frontmatter.fields.title).toBe("Saturn V");
    expect(b.frontmatter.fields.created).toBe("2026-10-17T00:00:00.000Z");
    // The shared messages are written exactly as in the parent.
    const text = serializeChat(b);
    expect(text).toContain(
      CHAT.slice(
        CHAT.indexOf("## User"),
        CHAT.indexOf("## Assistant", CHAT.indexOf("m_00000003")),
      ).trimEnd(),
    );
    expect(parent.body.messages).toHaveLength(4);
  });

  it("edits a user message: new id with edited-from, everything after it dropped", () => {
    const parent = parseChat(CHAT).chat;
    const b = buildBranch(parent, {
      kind: "edit",
      messageId: "m_00000003",
      text: "Which was the tallest?",
    });
    const msgs = b.body.messages;
    expect(msgs.map((m) => m.meta?.id).slice(0, 2)).toEqual(["m_00000001", "m_00000002"]);
    expect(msgs[2]).toMatchObject({
      role: "user",
      text: "Which was the tallest?",
      meta: { "edited-from": "m_00000003" },
    });
    expect(msgs[2]!.meta?.id).toMatch(/^m_[0-9a-z]{8}$/);
    expect(msgs[2]!.meta?.id).not.toBe("m_00000003");
    expect(b.frontmatter.fields.branch?.at).toBe("m_00000002");
    // Reloads the same.
    const again = parseChat(serializeChat(b)).chat;
    expect(again.body.messages.map((m) => m.text)).toEqual([
      "How many stages?",
      "Three.",
      "Which was the tallest?",
    ]);
    expect(again.frontmatter.fields.branch).toEqual(b.frontmatter.fields.branch);
    expect(again.body.messages[2]!.meta?.["edited-from"]).toBe("m_00000003");
  });

  it("editing the first message shares nothing (an empty `at`)", () => {
    const b = buildBranch(parseChat(CHAT).chat, {
      kind: "edit",
      messageId: "m_00000001",
      text: "Hi",
    });
    expect(b.body.messages.map((m) => m.text)).toEqual(["Hi"]);
    expect(b.frontmatter.fields.branch?.at).toBe("");
    expect(parseChat(serializeChat(b)).chat.frontmatter.fields.branch?.at).toBe("");
  });

  it("keeps a branch of a branch in the root's thread", () => {
    const first = buildBranch(parseChat(CHAT).chat, {
      kind: "regenerate",
      messageId: "m_00000004",
    });
    first.body.messages.push({
      role: "assistant",
      meta: { id: "m_0000000x" },
      text: "The first stage.",
    });
    const second = buildBranch(parseChat(serializeChat(first)).chat, {
      kind: "regenerate",
      messageId: "m_0000000x",
    });
    expect(second.frontmatter.fields.branch).toEqual({
      root: ROOT_ID,
      parent: first.frontmatter.fields.id,
      at: "m_00000003",
    });
  });

  it("refuses the wrong kind of message and unknown ids", () => {
    const parent = parseChat(CHAT).chat;
    expect(() => buildBranch(parent, { kind: "regenerate", messageId: "m_00000001" })).toThrow(
      /Only replies/,
    );
    expect(() => buildBranch(parent, { kind: "edit", messageId: "m_00000002", text: "x" })).toThrow(
      /Only your messages/,
    );
    expect(() => buildBranch(parent, { kind: "edit", messageId: "m_00000001", text: " " })).toThrow(
      /empty/,
    );
    expect(() => buildBranch(parent, { kind: "regenerate", messageId: "nope" })).toThrow(
      /isn't in this chat/,
    );
  });

  it("opens in the old plugin as an ordinary chat", () => {
    const b = buildBranch(parseChat(CHAT).chat, {
      kind: "edit",
      messageId: "m_00000003",
      text: "Which was the tallest?",
    });
    const loaded = pluginLoad(serializeChat(b));
    expect(loaded.meta.title).toBe("Saturn V");
    expect(loaded.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(loaded.messages[2]!.content).toContain("Which was the tallest?");
  });
});

describe("branch file names", () => {
  it("numbers branches in the parent's folder", () => {
    expect(familySlug("LLM Chats/saturn-v.md")).toBe("saturn-v");
    expect(familySlug("LLM Chats/saturn-v-branch-2.md")).toBe("saturn-v");
    expect(branchSlug("LLM Chats/saturn-v.md", [])).toBe("saturn-v-branch-1");
    expect(
      branchSlug("LLM Chats/saturn-v-branch-1.md", [
        "LLM Chats/saturn-v.md",
        "LLM Chats/saturn-v-branch-1.md",
        "LLM Chats/saturn-v-branch-3.md",
        "Other/saturn-v-branch-2.md",
      ]),
    ).toBe("saturn-v-branch-2");
  });
});

describe("branch files on disk", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());

  it("writes the branch next to the parent and leaves the parent alone", async () => {
    fs.files.set("lib-1/LLM Chats/saturn-v.md", CHAT);
    const parent = await openChatFile({ libraryId: "lib-1", path: "LLM Chats/saturn-v.md" });
    const { branch } = await createBranchFile(
      parent,
      { kind: "regenerate", messageId: "m_00000004" },
      ["LLM Chats/saturn-v.md"],
    );
    expect(branch.ref.path).toBe("LLM Chats/saturn-v-branch-1.md");
    expect(fs.files.get("lib-1/LLM Chats/saturn-v.md")).toBe(CHAT);
    expect(ids(fs.files.get("lib-1/LLM Chats/saturn-v-branch-1.md")!)).toEqual([
      "m_00000001",
      "m_00000002",
      "m_00000003",
    ]);
    expect(branch.chat.frontmatter.fields.branch?.parent).toBe(ROOT_ID);
  });

  it("gives a version 0 chat ids first, so a branch can point at it", async () => {
    const v0 = `---\ntype: Chat\ntitle: "Old"\ncreated: "2026-01-01T00:00:00.000Z"\nupdated: "2026-01-01T00:00:00.000Z"\nmodel: "gpt-4o"\nprovider: "openai"\ntags:\n  - llm-chats\n---\n\n## User\n\nhello\n\n## Assistant\n\nhi`;
    fs.files.set("lib-1/old.md", v0);
    const opened = await openChatFile({ libraryId: "lib-1", path: "old.md" });
    expect(opened.chat.body.messages[1]!.meta?.id).toBeUndefined();
    const parent = await ensureIds(opened);
    const onDisk = parseChat(fs.files.get("lib-1/old.md")!).chat;
    expect(onDisk.frontmatter.fields.id).toBe(parent.chat.frontmatter.fields.id);
    expect(onDisk.body.messages.every((m) => m.meta?.id)).toBe(true);
    // The old plugin still reads the same two turns.
    const plugin = pluginLoad(fs.files.get("lib-1/old.md")!).messages;
    expect(plugin.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(plugin[0]!.content).toContain("hello");
    expect(plugin[1]!.content).toContain("hi");

    const reply = parent.chat.body.messages[1]!.meta!.id!;
    const { branch } = await createBranchFile(parent, { kind: "regenerate", messageId: reply }, [
      "old.md",
    ]);
    expect(branch.ref.path).toBe("old-branch-1.md");
    expect(branch.chat.frontmatter.fields.branch?.parent).toBe(onDisk.frontmatter.fields.id);
    // Saving an already complete chat again isn't needed.
    const writes = fs.calls.filter((c) => c.cmd === "write_chat").length;
    await ensureIds(parent);
    expect(fs.calls.filter((c) => c.cmd === "write_chat").length).toBe(writes);
  });
});

describe("where a thread's chats diverge", () => {
  it("offers a switcher at each split, oldest first", () => {
    const root = { key: "root", ids: ["u1", "a1", "u2", "a2"], created: 1 };
    const regen = { key: "regen", ids: ["u1", "a1", "u2", "a2b"], created: 2 };
    const edit = { key: "edit", ids: ["u1", "a1", "u2e", "a2e"], created: 3 };
    const shorter = { key: "prefix", ids: ["u1", "a1"], created: 4 };
    expect(branchPoints(root, [regen, edit, shorter])).toEqual([
      { index: 2, options: ["root", "edit"], current: 0 },
      { index: 3, options: ["root", "regen"], current: 0 },
    ]);
    expect(branchPoints(edit, [root, regen])).toEqual([
      { index: 2, options: ["root", "regen", "edit"], current: 2 },
    ]);
    expect(branchPoints(root, [])).toEqual([]);
  });
});
