// What the sidebar shows beside a chat that isn't open: a pulsing dot while its reply is being
// written, and a still dot once it has finished, until you open the chat. Kept in memory only:
// a restart forgets it, and the chat file is never touched.

const running = new Set<string>();
/** Finished replies you haven't opened, with when each ended. */
const unseen = new Map<string, number>();
const listeners = new Set<() => void>();
/** The chat the main window shows now. */
let viewing: string | undefined;
/** Chats a chat view in this window shows now, with how many show each. */
const shown = new Map<string, number>();
const openedListeners = new Set<(key: string) => void>();
/** This window isn't the one you're using: it is behind Home or another app, or hidden. */
let away = false;

/** Whether this window is out of your sight. */
export const isAway = () => away;

const onScreen = () => [...(viewing === undefined ? [] : [viewing]), ...shown.keys()];

function changed() {
  for (const l of listeners) l();
}

export type ChatActivity = "running" | "unseen" | null;

export function activityOf(key: string): ChatActivity {
  return running.has(key) ? "running" : unseen.has(key) ? "unseen" : null;
}

/** Every chat with a reply being written, or finished and not opened, in this window. */
export function allActivity(): { running: string[]; finished: { key: string; at: number }[] } {
  return { running: [...running], finished: [...unseen].map(([key, at]) => ({ key, at })) };
}

/** Called whenever any chat's activity changes. Returns a function that stops listening. */
export function onActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A reply started. Starting another one clears the "finished" dot. */
export function replyStarted(key: string): void {
  running.add(key);
  unseen.delete(key);
  changed();
}

/** A reply ended, however it ended. A chat you are looking at gets no dot. */
export function replyEnded(key: string): void {
  running.delete(key);
  if (away || !onScreen().includes(key)) unseen.set(key, Date.now());
  else opened(key);
  changed();
}

/** The main window now shows this chat (or none). Opening a chat clears its dot. */
export function setViewing(key: string | undefined): void {
  viewing = key;
  if (key !== undefined && !away) opened(key);
}

/** You have seen this chat here, so other windows can drop their finished reply for it too. */
function opened(key: string): void {
  for (const l of openedListeners) l(key);
  forget(key);
}

/** Drops a chat's finished reply. */
export function forget(key: string): void {
  if (unseen.delete(key)) changed();
}

/** Called when you see a chat in this window. Returns a function that stops listening. */
export function onOpened(listener: (key: string) => void): () => void {
  openedListeners.add(listener);
  return () => openedListeners.delete(listener);
}

/** A chat view shows this chat until the returned function is called. */
export function showing(key: string): () => void {
  shown.set(key, (shown.get(key) ?? 0) + 1);
  if (!away) opened(key);
  return () => {
    const left = (shown.get(key) ?? 1) - 1;
    if (left > 0) shown.set(key, left);
    else shown.delete(key);
  };
}

if (typeof window !== "undefined") {
  window.addEventListener("blur", () => {
    // Focus moving into a frame on the page isn't leaving the window.
    away = !document.hasFocus();
  });
  window.addEventListener("focus", () => {
    away = false;
    for (const key of onScreen()) opened(key);
  });
}

/** For tests. */
export function resetActivity(): void {
  running.clear();
  unseen.clear();
  viewing = undefined;
  shown.clear();
  away = false;
  changed();
}
