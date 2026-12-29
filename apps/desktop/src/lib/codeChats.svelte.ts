// The code chats the sidebar and the Code page share: the list of Claude Code sessions, and which
// ones are running. Both are read again while something on screen is using them.
import {
  codeChatMarks,
  codeChatsAsking,
  codeChatsFinished,
  codeChatStatuses,
  getSettings,
  openCodeChat,
  markCodeChat,
  type CodeChatMark,
  listCodeChats,
  type CodeChatStatus,
  type CodeChatSummary,
  type CodeChatTarget,
} from "./backend";
import { isSeen, markSeen, RECENT } from "./needsYou";
import { href } from "./router";

/** How often the running sessions are checked, and how often the list is read again. */
export const STATUS_MS = 3000;
const LIST_EVERY = 5;

export const codeChats = $state<{
  sessions: CodeChatSummary[];
  status: Record<string, CodeChatStatus>;
  /** When each idle session last finished working, by id. */
  finished: Record<string, number>;
  /** The finished sessions whose last reply asks you something. */
  asking: string[];
  /** Pins and projects, by session id. */
  marks: Record<string, CodeChatMark>;
  listed: boolean;
  error: string | null;
  /** The app a click on a code chat opens it in; unset is Interfacer. */
  openIn: CodeChatTarget | undefined;
  /** Counts finished sessions seen or dismissed, which are kept outside Svelte's state. */
  seen: number;
}>({
  sessions: [],
  status: {},
  finished: {},
  asking: [],
  marks: {},
  listed: false,
  error: null,
  openIn: undefined,
  seen: 0,
});

export async function loadCodeChats(): Promise<void> {
  try {
    codeChats.sessions = await listCodeChats();
    codeChats.marks = await codeChatMarks();
    codeChats.error = null;
  } catch (e) {
    codeChats.error = String(e);
  } finally {
    codeChats.listed = true;
  }
  try {
    codeChats.openIn = (await getSettings()).settings.codeChatsOpenIn;
  } catch {
    codeChats.openIn = undefined;
  }
}

/** When a session finished, while that is still news: recent, and not opened or dismissed. */
export function finishedAt(id: string): number | undefined {
  const at = codeChats.finished[id];
  if (at === undefined || codeChats.status[id] !== "idle" || Date.now() - at >= RECENT) return;
  return codeChats.seen >= 0 && !isSeen(`code:${id}`, String(at)) ? at : undefined;
}

/**
 * When a session asked you something you haven't answered or dismissed. Opening it leaves this
 * in place, since the question is still waiting.
 */
export function askedAt(id: string): number | undefined {
  const at = codeChats.finished[id];
  if (at === undefined || !codeChats.asking.includes(id)) return;
  if (codeChats.status[id] !== "idle" || Date.now() - at >= RECENT) return;
  return codeChats.seen >= 0 && !isSeen(`ask:${id}`, String(at)) ? at : undefined;
}

/** You won't answer this session's question, so it stops being listed. */
export function dismissQuestion(id: string): void {
  const at = askedAt(id);
  if (at === undefined) return;
  seeCodeChat(id);
  markSeen(`ask:${id}`, String(at));
  codeChats.seen++;
}

/** You've opened or dismissed this session: it isn't marked as finished until it finishes anew. */
export function seeCodeChat(id: string): void {
  const at = finishedAt(id);
  if (at === undefined) return;
  markSeen(`code:${id}`, String(at));
  codeChats.seen++;
}

// Another window saw or dismissed one.
if (typeof window !== "undefined") window.addEventListener("storage", () => codeChats.seen++);

/**
 * For a click on a link to a code chat. With another app chosen, opens it there; otherwise the
 * link is followed. If that app can't open it, you get Interfacer's page, which says why.
 */
export function openChosen(event: MouseEvent, id: string): void {
  seeCodeChat(id);
  const target = codeChats.openIn;
  // ⌘-click and the like keep what they do for any link.
  if (!target || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  openCodeChat(id, target).catch(() => {
    location.hash = href({ name: "code", session: id });
  });
}

/** Pins a code chat or adds it to a project. Shown at once, and undone if it can't be saved. */
export async function setCodeChatMark(id: string, change: Partial<CodeChatMark>): Promise<void> {
  const before = codeChats.marks;
  const mark: CodeChatMark = { pinned: false, ...before[id], ...change };
  if (mark.project === "") delete mark.project;
  codeChats.marks = { ...before, [id]: mark };
  try {
    await markCodeChat(id, mark);
  } catch (e) {
    codeChats.marks = before;
    throw e;
  }
}

async function loadStatus(): Promise<void> {
  try {
    codeChats.status = await codeChatStatuses();
  } catch {
    // Without it the list still works; there are just no dots.
    codeChats.status = {};
  }
  try {
    codeChats.finished = (await codeChatsFinished()) ?? {};
  } catch {
    codeChats.finished = {};
  }
  try {
    codeChats.asking = (await codeChatsAsking()) ?? [];
  } catch {
    codeChats.asking = [];
  }
}

let users = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let ticks = 0;

function refresh() {
  void loadCodeChats();
  void loadStatus();
}

/** Keeps the list and statuses current until the returned function is called. */
export function watchCodeChats(): () => void {
  if (users++ === 0) {
    refresh();
    timer = setInterval(() => {
      // Nothing to show while the window is out of sight.
      if (document.hidden) return;
      void loadStatus();
      if (++ticks % LIST_EVERY === 0) void loadCodeChats();
    }, STATUS_MS);
    window.addEventListener("focus", refresh);
  }
  return () => {
    if (--users > 0) return;
    clearInterval(timer);
    window.removeEventListener("focus", refresh);
  };
}

/** For tests. */
export function resetCodeChats(): void {
  codeChats.sessions = [];
  codeChats.status = {};
  codeChats.finished = {};
  codeChats.asking = [];
  codeChats.marks = {};
  codeChats.listed = false;
  codeChats.error = null;
  codeChats.openIn = undefined;
}
