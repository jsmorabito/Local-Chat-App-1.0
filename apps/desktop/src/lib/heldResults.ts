// Tool results Auto's prompt-injection screen flagged (task 7.3b), waiting for the user to pass
// them to the assistant or withhold them. Kept outside the chat view, like approvals, so a
// prompt survives the view being re-created mid-reply and only the right chat shows it.
import type { Signal } from "./injection";

export interface HeldResult {
  id: string;
  chatKey: string;
  tool: string;
  reason: string;
  signals: Signal[];
  /** The start of the result, for the user to look at. */
  preview: string;
}

type Listener = (held: HeldResult[]) => void;

const PREVIEW_CHARS = 2000;
const waiting = new Map<string, { item: HeldResult; resolve: (allow: boolean) => void }>();
const listeners = new Set<Listener>();

function notify() {
  const all = [...waiting.values()].map((w) => w.item);
  for (const l of listeners) l(all);
}

/**
 * Hold a flagged result until the user answers. Resolves `true` to pass it on, `false` to
 * withhold it. Stopping the reply withholds it.
 */
export function hold(
  item: Omit<HeldResult, "id" | "preview"> & { result: string },
  signal?: AbortSignal,
): Promise<boolean> {
  const id = `held-${crypto.randomUUID()}`;
  const { result, ...rest } = item;
  const preview =
    result.length <= PREVIEW_CHARS ? result : `${result.slice(0, PREVIEW_CHARS)}\n[…]`;
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (allow: boolean) => {
      signal?.removeEventListener("abort", onAbort);
      if (waiting.delete(id)) notify();
      resolve(allow);
    };
    const onAbort = () => finish(false);
    signal?.addEventListener("abort", onAbort, { once: true });
    waiting.set(id, { item: { ...rest, id, preview }, resolve: finish });
    notify();
  });
}

export function answerHeld(id: string, allow: boolean): void {
  waiting.get(id)?.resolve(allow);
}

export function watchHeld(chatKey: string, listener: Listener): () => void {
  const l: Listener = (all) => listener(all.filter((h) => h.chatKey === chatKey));
  listeners.add(l);
  l([...waiting.values()].map((w) => w.item));
  return () => listeners.delete(l);
}

/** Follow every held result waiting, whichever chat it is in. */
export function watchAllHeld(listener: Listener): () => void {
  listeners.add(listener);
  listener([...waiting.values()].map((w) => w.item));
  return () => listeners.delete(listener);
}

/** Follow which chats have a held result waiting; the listener is called right away. */
export function watchHeldChats(listener: (chatKeys: Set<string>) => void): () => void {
  const l: Listener = (all) => listener(new Set(all.map((h) => h.chatKey)));
  listeners.add(l);
  l([...waiting.values()].map((w) => w.item));
  return () => listeners.delete(l);
}

/** For tests. */
export function resetHeld(): void {
  for (const w of [...waiting.values()]) w.resolve(false);
  waiting.clear();
}
