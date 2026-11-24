// Chats a reply links to (`[[LLM Chats/Trip.md|Trip]]`): which saved chat a link means, so the
// view can show it as a chip that opens it. The list of chats is read once and kept for a few
// seconds, since every reply on screen asks.
import { listChats } from "./backend";
import { toItem, type SidebarItem } from "./chatList";

const FRESH_MS = 5000;
let cache: { at: number; items: SidebarItem[] } | null = null;
let pending: Promise<SidebarItem[]> | null = null;

/** Every saved chat (each branch too), from a cache at most a few seconds old. */
export function chatIndex(): Promise<SidebarItem[]> {
  if (cache && Date.now() - cache.at < FRESH_MS) return Promise.resolve(cache.items);
  pending ??= listChats()
    .then((list) => list.chats.map(toItem))
    .catch(() => cache?.items ?? [])
    .then((items) => {
      cache = { at: Date.now(), items };
      pending = null;
      return items;
    });
  return pending;
}

/** The cached list when it's fresh, so chips can be drawn at once (no flash of plain text). */
export function freshChats(): SidebarItem[] | null {
  return cache && Date.now() - cache.at < FRESH_MS ? cache.items : null;
}

/** How long ago the list was read (Infinity when it hasn't been). */
export function chatIndexAge(): number {
  return cache ? Date.now() - cache.at : Infinity;
}

/** Forget the cached list (tests, and after a chat is made or renamed). */
export function forgetChatIndex(): void {
  cache = null;
  pending = null;
}

const withMd = (p: string) => (/\.md$/i.test(p) ? p : `${p}.md`);
const fileName = (p: string) => p.split("/").at(-1) ?? p;

/**
 * The chat a link target names: its path in a library (with or without `.md`, a library's id in
 * front or not), then its file name anywhere, then its title. Nothing when it isn't a chat.
 */
export function resolveChat(target: string, items: SidebarItem[]): SidebarItem | null {
  const raw = target.trim().replace(/^\/+/, "");
  if (!raw) return null;
  const wanted = withMd(raw).toLowerCase();
  const byPath = items.find(
    (i) => i.path.toLowerCase() === wanted || i.key.toLowerCase() === wanted,
  );
  if (byPath) return byPath;
  const name = fileName(wanted);
  const byName = items
    .filter((i) => fileName(i.path).toLowerCase() === name)
    .sort((a, b) => a.path.length - b.path.length)[0];
  if (byName) return byName;
  const title = raw.replace(/\.md$/i, "").toLowerCase();
  return items.find((i) => i.title.trim().toLowerCase() === title) ?? null;
}
