import { describe, expect, it } from "vitest";
import { sidebarItems, toItem, type ChatListing } from "./chatList";

const listing = (
  path: string,
  frontmatter: string,
  over: Partial<ChatListing> = {},
): ChatListing => ({
  libraryId: "lib-a",
  libraryLabel: "Dev Vault",
  path,
  frontmatter,
  modifiedMs: 1_000,
  ...over,
});

describe("sidebar items", () => {
  it("reads title, updated and id from frontmatter", () => {
    const item = toItem(
      listing(
        "LLM Chats/x.md",
        'type: Chat\ntitle: "Saturn V"\nupdated: "2026-10-16T09:00:00.000Z"\nid: "abc"\n',
      ),
    );
    expect(item).toMatchObject({
      key: "lib-a/LLM Chats/x.md",
      title: "Saturn V",
      updated: Date.parse("2026-10-16T09:00:00.000Z"),
      id: "abc",
      thread: "abc",
      unreadable: false,
    });
  });

  it("falls back to the file name and file time", () => {
    expect(toItem(listing("Folder/old chat.md", "type: Chat\n"))).toMatchObject({
      title: "old chat",
      updated: 1_000,
    });
  });

  it("keeps unreadable chats visible", () => {
    const item = toItem(listing("bad.md", 'type: Chat\ntitle: "unterminated\n'));
    expect(item).toMatchObject({ title: "bad", unreadable: true });
  });

  it("sorts newest first and shows one item per thread", () => {
    const items = sidebarItems({
      problems: [],
      chats: [
        listing("old.md", 'type: Chat\ntitle: "Old"\nupdated: "2026-01-01T00:00:00Z"\n'),
        listing(
          "root.md",
          'type: Chat\ntitle: "Root"\nid: "t1"\nupdated: "2026-05-01T00:00:00Z"\n',
        ),
        listing(
          "root-branch-2.md",
          'type: Chat\ntitle: "Root"\nid: "b1"\nupdated: "2026-06-01T00:00:00Z"\nbranch:\n  root: "t1"\n  parent: "t1"\n  at: "m_1"\n',
        ),
        listing("other.md", 'type: Chat\ntitle: "Other"\nupdated: "2026-03-01T00:00:00Z"\n', {
          libraryId: "lib-b",
          libraryLabel: "App",
        }),
      ],
    });
    expect(items.map((i) => [i.title, i.path, i.branchCount, i.libraryLabel])).toEqual([
      ["Root", "root-branch-2.md", 2, "Dev Vault"],
      ["Other", "other.md", 1, "App"],
      ["Old", "old.md", 1, "Dev Vault"],
    ]);
  });
});
