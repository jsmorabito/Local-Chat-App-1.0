// The code chats the sidebar and the Code page share: the list of Claude Code sessions, and which
// ones are running. Both are read again while something on screen is using them.
import {
  codeChatStatuses,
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
  listed: boolean;
  error: string | null;
}>({ sessions: [], status: {}, listed: false, error: null });

export async function loadCodeChats(): Promise<void> {
  try {
    codeChats.sessions = await listCodeChats();
    codeChats.error = null;
  } catch (e) {
    codeChats.error = String(e);
  } finally {
    codeChats.listed = true;
  }
}

async function loadStatus(): Promise<void> {
  try {
    codeChats.status = await codeChatStatuses();
  } catch {
    // Without it the list still works; there are just no dots.
    codeChats.status = {};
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
  codeChats.listed = false;
  codeChats.error = null;
}
