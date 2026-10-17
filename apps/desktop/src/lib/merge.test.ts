import { parseChat, serializeChat, type Chat, type Message } from "@local-chat/chat-format";
import { describe, expect, it } from "vitest";
import { mergeChats } from "./merge";

const BASE = `---
type: Chat
title: "Saturn V"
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

<!-- chat:msg {"id":"m_00000001","time":"2026-10-16T09:00:00.000Z"} -->
How many stages?

## Assistant

<!-- chat:msg {"id":"m_00000002","time":"2026-10-16T09:00:04.000Z"} -->
Three.
`;

const load = (text: string): Chat => parseChat(text).chat;
const msg = (id: string, role: "user" | "assistant", text: string): Message => ({
  role,
  meta: { id, time: "2026-10-16T10:00:00.000Z" },
  text,
});
const texts = (c: Chat) => c.body.messages.map((m) => m.text);

describe("three-way chat merge", () => {
  it("keeps messages added on both sides: disk first, then ours", () => {
    const base = load(BASE);
    const ours = load(BASE);
    ours.body.messages.push(msg("m_0000000a", "user", "Ours"));
    const theirs = load(BASE);
    theirs.body.messages.push(msg("m_0000000b", "user", "Theirs"));
    const { merged, conflicts } = mergeChats(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(texts(merged)).toEqual(["How many stages?", "Three.", "Theirs", "Ours"]);
  });

  it("combines a rename here with new messages on disk", () => {
    const base = load(BASE);
    const ours = load(BASE);
    ours.frontmatter.fields.title = "Rocket stages";
    const theirs = load(BASE);
    theirs.body.messages.push(msg("m_0000000b", "user", "Added in Obsidian"));
    const { merged, conflicts } = mergeChats(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(merged.frontmatter.fields.title).toBe("Rocket stages");
    expect(texts(merged)).toContain("Added in Obsidian");
  });

  it("reports a conflict when both sides change the same field differently, keeping the disk value", () => {
    const base = load(BASE);
    const ours = load(BASE);
    ours.frontmatter.fields.title = "Ours";
    const theirs = load(BASE);
    theirs.frontmatter.fields.title = "Theirs";
    const { merged, conflicts } = mergeChats(base, ours, theirs);
    expect(merged.frontmatter.fields.title).toBe("Theirs");
    expect(conflicts).toEqual(["“title” was changed both here and on disk"]);
  });

  it("takes the later 'updated' instead of reporting a conflict", () => {
    const base = load(BASE);
    const ours = load(BASE);
    ours.frontmatter.fields.updated = "2026-10-17T10:00:00.000Z";
    const theirs = load(BASE);
    theirs.frontmatter.fields.updated = "2026-10-17T09:00:00.000Z";
    const { merged, conflicts } = mergeChats(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(merged.frontmatter.fields.updated).toBe("2026-10-17T10:00:00.000Z");
  });

  it("restores v1 keys the old plugin dropped while keeping the message it added", () => {
    const base = load(BASE);
    const ours = load(BASE);
    ours.body.messages.push(msg("m_0000000a", "user", "Ours"));
    // What the current plugin writes after appending a turn: only its known keys survive.
    const pluginSaved =
      BASE.replace(/chat-format: 1\nid: "[^"]+"\npermission-mode: "manual"\n/, "") +
      "\n## User\n\nFrom the plugin";
    const theirs = load(pluginSaved);
    expect(theirs.frontmatter.fields.id).toBeUndefined();
    const { merged, conflicts } = mergeChats(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(merged.frontmatter.fields).toMatchObject({
      chatFormat: 1,
      id: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07",
      permissionMode: "manual",
    });
    expect(merged.version).toBe(1);
    expect(texts(merged)).toEqual(["How many stages?", "Three.", "From the plugin", "Ours"]);
    const reparsed = load(serializeChat(merged));
    expect(reparsed.frontmatter.fields.id).toBe("3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07");
    expect(texts(reparsed)).toEqual(texts(merged));
  });

  it("applies an edit made here when the disk copy is unchanged, and flags edits on both sides", () => {
    const base = load(BASE);
    const ours = load(BASE);
    ours.body.messages[0]!.text = "How many stages? (edited)";
    const theirs = load(BASE);
    theirs.body.messages.push(msg("m_0000000b", "assistant", "More"));
    let r = mergeChats(base, ours, theirs);
    expect(r.conflicts).toEqual([]);
    expect(texts(r.merged)[0]).toBe("How many stages? (edited)");

    const theirs2 = load(BASE);
    theirs2.body.messages[0]!.text = "How many stages?? (edited on disk)";
    r = mergeChats(base, ours, theirs2);
    expect(texts(r.merged)[0]).toBe("How many stages?? (edited on disk)");
    expect(r.conflicts).toEqual(["A message was edited both here and on disk"]);
  });

  it("honours deletions on either side unless the other side changed that message", () => {
    const base = load(BASE);
    const ours = load(BASE);
    const theirs = load(BASE);
    theirs.body.messages.splice(1, 1); // deleted on disk
    expect(texts(mergeChats(base, ours, theirs).merged)).toEqual(["How many stages?"]);

    const ours2 = load(BASE);
    ours2.body.messages[1]!.text = "Three (edited)";
    const r = mergeChats(base, ours2, theirs);
    expect(r.conflicts).toEqual(["A message edited here was deleted on disk"]);
  });

  it("merges version 0 messages without ids by role and text", () => {
    const v0 = `---
type: Chat
title: "Old"
created: "2026-01-01T00:00:00.000Z"
updated: "2026-01-01T00:00:00.000Z"
model: "gpt-4o"
provider: "openai"
tags:
  - llm-chats
---

## User

hello

## Assistant

hi`;
    const base = load(v0);
    const ours = load(v0);
    ours.body.messages.push(msg("m_0000000a", "user", "from the app"));
    const theirs = load(v0 + "\n\n## User\n\nfrom the plugin");
    const { merged, conflicts } = mergeChats(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(texts(merged)).toEqual(["hello", "hi", "from the plugin", "from the app"]);
  });

  it("keeps the untouched parts of the disk file byte for byte", () => {
    const base = load(BASE);
    const ours = load(BASE);
    ours.body.messages.push(msg("m_0000000a", "user", "Ours"));
    const theirs = load(BASE);
    const out = serializeChat(mergeChats(base, ours, theirs).merged);
    expect(out.startsWith(BASE.trimEnd())).toBe(true);
  });
});
