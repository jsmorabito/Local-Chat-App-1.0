// What the sidebar shows beside a chat that isn't open: a pulsing dot while its reply is being
// written, and a still dot once it has finished, until you open the chat. Kept in memory only:
// a restart forgets it, and the chat file is never touched.

const running = new Set<string>();
const unseen = new Set<string>();
const listeners = new Set<() => void>();
/** The chat the main window shows now. */
let viewing: string | undefined;

function changed() {
  for (const l of listeners) l();
}

export type ChatActivity = "running" | "unseen" | null;

export function activityOf(key: string): ChatActivity {
  return running.has(key) ? "running" : unseen.has(key) ? "unseen" : null;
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
  if (key !== viewing) unseen.add(key);
  changed();
}

/** The main window now shows this chat (or none). Opening a chat clears its dot. */
export function setViewing(key: string | undefined): void {
  viewing = key;
  if (key !== undefined && unseen.delete(key)) changed();
}

/** For tests. */
export function resetActivity(): void {
  running.clear();
  unseen.clear();
  viewing = undefined;
  changed();
}
