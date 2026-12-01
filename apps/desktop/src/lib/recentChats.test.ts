import { describe, expect, it } from "vitest";
import type { SidebarItem } from "./chatList";
import { recentChats, shortAge } from "./recentChats";

const now = Date.UTC(2026, 10, 30, 12);
const ago = (ms: number) => now - ms;
const M = 60_000;
const H = 60 * M;
const D = 24 * H;

describe("shortAge", () => {
  it("says how long ago in a few characters", () => {
    expect(shortAge(ago(10_000), now)).toBe("now");
    expect(shortAge(ago(5 * M), now)).toBe("5m");
    expect(shortAge(ago(3 * H), now)).toBe("3h");
    expect(shortAge(ago(2 * D), now)).toBe("2d");
    expect(shortAge(ago(15 * D), now)).toBe("2w");
    expect(shortAge(ago(70 * D), now)).toBe("2mo");
    expect(shortAge(ago(400 * D), now)).toBe("1y");
  });

  it("treats a time in the future as now", () => {
    expect(shortAge(now + H, now)).toBe("now");
  });
});

describe("recentChats", () => {
  const item = (key: string, updated: number) => ({ key, updated }) as SidebarItem;
  const items = [item("a", 1), item("b", 5), item("c", 3), item("d", 4)];

  it("puts waiting chats first, then the newest", () => {
    const keys = recentChats(items, new Set(["c"])).map(
      (r) => `${r.item.key}${r.waiting ? "!" : ""}`,
    );
    expect(keys).toEqual(["c!", "b", "d", "a"]);
  });

  it("keeps to the limit", () => {
    expect(recentChats(items, new Set(), 2).map((r) => r.item.key)).toEqual(["b", "d"]);
  });
});
