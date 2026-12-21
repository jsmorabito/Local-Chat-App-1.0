// Replies in progress, by chat key. They live here rather than in a component so a reply keeps
// streaming when the view changes (a new chat navigates to its file as soon as it exists).
import { replyEnded, replyStarted } from "./activity";
import type { OpenChat } from "./chats";
import { streamReply, type ReplyTarget, type StreamOptions } from "./streamReply";

export type StreamListener = (open: OpenChat, done: boolean) => void;

interface ActiveStream {
  latest: OpenChat;
  controller: AbortController;
  /** The user sent a new message: the reply wraps up at the next safe point. */
  redirect: boolean;
  listeners: Set<StreamListener>;
  finished: Promise<OpenChat>;
}

const active = new Map<string, ActiveStream>();

export function isStreaming(key: string): boolean {
  return active.has(key);
}

export function startStream(
  key: string,
  open: OpenChat,
  target: ReplyTarget,
  options: Omit<StreamOptions, "signal" | "onUpdate" | "shouldYield"> = {},
): Promise<OpenChat> {
  if (active.has(key)) throw new Error("A reply is already streaming in this chat");
  const controller = new AbortController();
  const stream: ActiveStream = {
    latest: open,
    controller,
    redirect: false,
    listeners: new Set(),
    finished: Promise.resolve(open),
  };
  active.set(key, stream);
  replyStarted(key);
  stream.finished = streamReply(open, target, {
    ...options,
    signal: controller.signal,
    shouldYield: () => stream.redirect,
    onUpdate: (o) => {
      stream.latest = o;
      for (const l of stream.listeners) l(o, false);
    },
  })
    .then((final) => {
      stream.latest = final;
      return final;
    })
    .finally(() => {
      active.delete(key);
      replyEnded(key);
      for (const l of stream.listeners) l(stream.latest, true);
    });
  return stream.finished;
}

/** Follow a reply in progress; the listener is called right away with the latest state. */
export function subscribe(key: string, listener: StreamListener): () => void {
  const stream = active.get(key);
  if (!stream) return () => {};
  stream.listeners.add(listener);
  listener(stream.latest, false);
  return () => stream.listeners.delete(listener);
}

export function stopStream(key: string): void {
  active.get(key)?.controller.abort();
}

/**
 * Ask the reply in progress to wrap up at the next safe point (a tool already running finishes,
 * the rest are skipped), because the user sent a new message. `on = false` takes the request
 * back (the message was undone); it is too late if the reply has already wrapped up. Unlike `stopStream` the reply is
 * kept, so the model sees what it did. Returns whether there was a reply to ask.
 */
export function redirectStream(key: string, on = true): boolean {
  const stream = active.get(key);
  if (!stream) return false;
  stream.redirect = on;
  return true;
}
