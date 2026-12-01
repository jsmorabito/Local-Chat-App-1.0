// The short list of chats under a new chat's message box: chats waiting on you first, then the
// most recently updated, each with a compact age like "15d".
import type { SidebarItem } from "./chatList";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/** How long ago, in the fewest characters: "now", "5m", "3h", "2d", "4w", "6mo", "1y". */
export function shortAge(updated: number, now: number = Date.now()): string {
  const ago = Math.max(0, now - updated);
  if (ago < MINUTE) return "now";
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)}m`;
  if (ago < DAY) return `${Math.floor(ago / HOUR)}h`;
  if (ago < WEEK) return `${Math.floor(ago / DAY)}d`;
  if (ago < MONTH) return `${Math.floor(ago / WEEK)}w`;
  if (ago < YEAR) return `${Math.floor(ago / MONTH)}mo`;
  return `${Math.floor(ago / YEAR)}y`;
}

export interface RecentChat {
  item: SidebarItem;
  waiting: boolean;
}

/** Up to `limit` chats: those waiting on you (newest first), then the rest, newest first. */
export function recentChats(items: SidebarItem[], waiting: Set<string>, limit = 6): RecentChat[] {
  return items
    .map((item) => ({ item, waiting: waiting.has(item.key) }))
    .sort((a, b) => Number(b.waiting) - Number(a.waiting) || b.item.updated - a.item.updated)
    .slice(0, limit);
}
