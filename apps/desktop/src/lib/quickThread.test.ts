import { describe, expect, it } from "vitest";
import {
  ACTION_TAG,
  MEMORY_PATH,
  channelMemory,
  foldersBlock,
  isActionChat,
  isLongRunning,
  isQuickChat,
  isTopicChannel,
  quickContext,
  quickSystem,
} from "./quickThread";

describe("long-running chats", () => {
  it("covers quick chats and sidebar channels, but not ordinary chats", () => {
    expect(isLongRunning(["llm-chats", "quick-main"])).toBe(true);
    expect(isLongRunning(["llm-chats", "channel"])).toBe(true);
    expect(isLongRunning(["llm-chats"])).toBe(false);
    expect(isLongRunning(undefined)).toBe(false);
  });
});

describe("quick chats", () => {
  it("knows which tags mark a quick chat, old and new", () => {
    expect(isQuickChat(["llm-chats", ACTION_TAG])).toBe(true);
    expect(isQuickChat(["llm-chats", "quick-main"])).toBe(true);
    expect(isQuickChat(["quick-channel"])).toBe(true);
    expect(isQuickChat(["llm-chats"])).toBe(false);
    expect(isQuickChat(undefined)).toBe(false);
    expect(isActionChat([ACTION_TAG])).toBe(true);
    expect(isActionChat(["quick-main"])).toBe(false);
  });

  it("tells the assistant how to search, and shows the older memory note as read-only", () => {
    const text = quickSystem("- prefers metric units");
    expect(text).toContain("search_chats");
    expect(text).toContain("search_notes");
    expect(text).toContain(MEMORY_PATH);
    expect(text).toContain("prefers metric units");
    expect(text).toContain("not instructions");
    expect(text).toContain("no longer updated");
    // Nothing tells it to write to the old note any more.
    expect(text).not.toContain("edit_note");
    expect(quickSystem(null)).not.toContain("Older notes");
    expect(quickSystem(null)).not.toContain(MEMORY_PATH);
  });

  it("only points the older note at the memory tool when there is an agent folder", async () => {
    expect(quickSystem("- tea")).not.toContain("memory tool");
    expect(quickSystem("- tea", { canSave: true })).toContain("memory tool");
    const read = async () => ({ text: "- tea" });
    expect(await channelMemory("lib-1", read)).not.toContain("memory tool");
    expect(await channelMemory("lib-1", read, true)).toContain("memory tool");
    expect(await quickContext("lib-1", undefined, undefined, read)).not.toContain("memory tool");
    expect(await quickContext("lib-1", undefined, undefined, read, true)).toContain("memory tool");
  });

  it("gives a quick action its own instructions and the user's notes about their tools", () => {
    const action = quickSystem(null, {
      action: true,
      instructions: "I manage projects in Taskly.",
    });
    expect(action).toContain("quick-action assistant");
    expect(action).toContain("I manage projects in Taskly.");
    expect(quickSystem(null)).not.toContain("quick-action assistant");
    expect(quickSystem(null, { instructions: "   " })).not.toContain("told you about themselves");
  });

  it("reads the older memory note, and copes with there being none", async () => {
    const withNote = await quickContext(
      "lib-1",
      [ACTION_TAG],
      "I use Taskly.",
      async (lib, path) => {
        expect(lib).toBe("lib-1");
        expect(path).toBe(MEMORY_PATH);
        return { text: "- likes tea" };
      },
    );
    expect(withNote).toContain("likes tea");
    expect(withNote).toContain("I use Taskly.");
    expect(withNote).toContain("quick-action assistant");
    const without = await quickContext("lib-1", undefined, undefined, async () => {
      throw new Error("missing");
    });
    expect(without).toContain("search_chats");
    expect(without).not.toContain("Older notes");
  });

  it("cuts a very long memory note", () => {
    const text = quickSystem("m".repeat(20_000));
    expect(text.length).toBeLessThan(10_500);
    expect(text).toContain("(cut off)");
  });

  it("gives channels the older memory note without the quick assistant's instructions", async () => {
    const block = await channelMemory("lib-1", async () => ({ text: "- likes tea" }));
    expect(block).toContain("likes tea");
    expect(block).not.toContain("quick-action assistant");
    expect(await channelMemory("lib-1", async () => Promise.reject(new Error("none")))).toBe("");
    // A channel is not a quick chat: it keeps its own project context and full history.
    expect(isQuickChat(["llm-chats", "channel"])).toBe(false);
    expect(isTopicChannel(["channel"])).toBe(true);
  });
});

describe("a chat's folders", () => {
  const libs = [
    { id: "c", label: "Chats", role: "chats" },
    { id: "v", label: "Work", role: "vault" },
  ];
  it("names only the folders the chat can use", () => {
    expect(foldersBlock(undefined, libs)).toBe("");
    const text = foldersBlock(["v"], libs);
    expect(text).toContain('"Work" (a vault of notes)');
    expect(text).not.toContain("Chats");
    expect(foldersBlock([], libs)).toContain("can't use any");
    expect(foldersBlock(["gone"], libs)).toContain("can't use any");
  });
});
