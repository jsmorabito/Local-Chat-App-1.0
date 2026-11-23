import { describe, expect, it } from "vitest";
import type { SidebarItem } from "./chatList";
import { isArchived, isPinned, splitChats } from "./chatActions";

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
});
