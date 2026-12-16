import { describe, expect, it } from "vitest";
import type { SidebarItem } from "./chatList";
import { isArchived, isChannel, isPinned, splitChats } from "./chatActions";

const item = (key: string, tags?: string[]): SidebarItem => ({
  key,
  libraryId: "lib",
  libraryLabel: "Lib",
  path: `${key}.md`,
  title: key,
  updated: 0,
  thread: key,
  branchCount: 1,
  unreadable: false,
  ...(tags ? { tags } : {}),
});

describe("chat sections", () => {
  it("reads pinned and archived from the tags", () => {
    expect(isPinned(item("a", ["llm-chats", "pinned"]))).toBe(true);
    expect(isPinned(item("a", ["llm-chats"]))).toBe(false);
    expect(isArchived(item("a", ["archived"]))).toBe(true);
    expect(isArchived(item("a"))).toBe(false);
  });

  it("splits pinned, ordinary and archived chats, keeping order", () => {
    const out = splitChats([
      item("one"),
      item("two", ["pinned"]),
      item("three", ["archived"]),
      item("four", ["pinned", "archived"]),
      item("five", ["llm-chats"]),
    ]);
    expect(out.pinned.map((i) => i.key)).toEqual(["two"]);
    expect(out.rest.map((i) => i.key)).toEqual(["one", "five"]);
    // An archived chat is archived even if it still carries a pin tag.
    expect(out.archived.map((i) => i.key)).toEqual(["three", "four"]);
  });

  it("keeps a helper's chat in its own group", () => {
    const out = splitChats([item("one"), item("two", ["llm-chats", "subagent"])]);
    expect(out.rest.map((i) => i.key)).toEqual(["one"]);
    expect(out.helpers.map((i) => i.key)).toEqual(["two"]);
    expect(out.archived).toEqual([]);
  });

  it("puts channels in their own group, apart from independent chats", () => {
    const out = splitChats([
      item("one"),
      item("chan", ["llm-chats", "channel"]),
      item("old", ["quick-channel"]),
      item("main", ["quick-main"]),
      item("pinned-chan", ["quick-channel", "pinned"]),
      item("gone", ["quick-channel", "archived"]),
    ]);
    expect(isChannel(item("x", ["channel"]))).toBe(true);
    expect(isChannel(item("x", ["pinned"]))).toBe(false);
    expect(out.main?.key).toBe("main");
    expect(out.channels.map((i) => i.key)).toEqual(["chan", "old", "pinned-chan"]);
    expect(out.rest.map((i) => i.key)).toEqual(["one"]);
    expect(out.pinned).toEqual([]);
    expect(out.archived.map((i) => i.key)).toEqual(["gone"]);
  });
});
