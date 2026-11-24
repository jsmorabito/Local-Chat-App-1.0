// Which saved chat a reply's wikilink means.
import { describe, expect, it } from "vitest";
import type { SidebarItem } from "./chatList";
import { resolveChat } from "./chatLinks";

const item = (libraryId: string, path: string, title: string): SidebarItem =>
  ({ key: `${libraryId}/${path}`, libraryId, path, title }) as SidebarItem;

const ITEMS = [
  item("lib-1", "LLM Chats/trip-planning.md", "Trip planning"),
  item("lib-1", "LLM Chats/old/trip-planning.md", "Trip planning (old)"),
  item("lib-2", "Chats/saturn.md", "Saturn V stages"),
];

describe("finding the chat a link means", () => {
  it("matches the path, with or without .md or the library in front", () => {
    expect(resolveChat("LLM Chats/old/trip-planning.md", ITEMS)?.title).toBe("Trip planning (old)");
    expect(resolveChat("Chats/saturn", ITEMS)?.key).toBe("lib-2/Chats/saturn.md");
    expect(resolveChat("lib-2/Chats/saturn.md", ITEMS)?.title).toBe("Saturn V stages");
  });

  it("falls back to the file name (shortest path wins), then the title", () => {
    expect(resolveChat("trip-planning", ITEMS)?.path).toBe("LLM Chats/trip-planning.md");
    expect(resolveChat("saturn v stages", ITEMS)?.key).toBe("lib-2/Chats/saturn.md");
  });

  it("finds nothing for a note that isn't a chat", () => {
    expect(resolveChat("Notes/Apollo 11.md", ITEMS)).toBeNull();
    expect(resolveChat("  ", ITEMS)).toBeNull();
  });
});
