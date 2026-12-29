// The code chats the sidebar and the Code page share: the list of Claude Code sessions, and which
// ones are running. Both are read again while something on screen is using them.
import {
  codeChatMarks,
  codeChatsFinished,
  codeChatStatuses,
  markCodeChat,
  type CodeChatMark,
  listCodeChats,
  type CodeChatStatus,
  type CodeChatSummary,
} from "./backend";

/** How often the running sessions are checked, and how often the list is read again. */
export const STATUS_MS = 3000;
const LIST_EVERY = 5;

export const codeChats = $state<{
  sessions: CodeChatSummary[];
  status: Record<string, CodeChatStatus>;
  /** When each idle session last finished working, by id. */
  finished: Record<string, number>;
  /** Pins and projects, by session id. */
  marks: Record<string, CodeChatMark>;
  listed: boolean;
  error: string | null;
}>({ sessions: [], status: {}, finished: {}, marks: {}, listed: false, error: null });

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
    codeChats.finished = await codeChatsFinished();
  } catch {
    codeChats.finished = {};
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
  codeChats.marks = {};
  codeChats.listed = false;
  codeChats.error = null;
}
