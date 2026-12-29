// Tool calls waiting for the user (task 5.2b). Rust holds each call and emits an approval
// request; this store keeps them by chat, outside the chat view, so a prompt survives the view
// being re-created (a new chat or branch opening mid-reply) and only the right chat shows it.
import {
  answerToolApproval,
  type Remember,
  cancelToolCall,
  onToolApproval,
  onToolApprovalSettled,
  type ApprovalRequest,
} from "./backend";

type Listener = (pending: ApprovalRequest[]) => void;

/** Part of Rust's refusal for a call that is no longer waiting (`NOT_WAITING` in gate.rs; a Rust test pins the wording). */
const GONE = "isn't waiting for approval";

const pending = new Map<string, ApprovalRequest>();
const listeners = new Set<Listener>();
let listening: Promise<void> | null = null;

function notify() {
  const all = [...pending.values()];
  for (const l of listeners) l(all);
}

/** Start listening for Rust's approval requests (once). */
export function ensureListening(): Promise<void> {
  listening ??= Promise.all([
    onToolApproval((request) => {
      pending.set(request.invocationId, request);
      notify();
    }),
    // Rust ended the call without the user: a stopped reply, a dropped connection.
    onToolApprovalSettled(settled),
  ]).then(() => {});
  return listening;
}

/** Follow the requests waiting for `chatKey`; the listener is called right away. */
export function watchApprovals(
  chatKey: string,
  listener: (requests: ApprovalRequest[]) => void,
): () => void {
  void ensureListening();
  const l: Listener = (all) => listener(all.filter((r) => r.chatKey === chatKey));
  listeners.add(l);
  l([...pending.values()]);
  return () => listeners.delete(l);
}

/** Follow every request waiting, whichever chat it is in. */
export function watchAllApprovals(listener: (requests: ApprovalRequest[]) => void): () => void {
  void ensureListening();
  listeners.add(listener);
  listener([...pending.values()]);
  return () => listeners.delete(listener);
}

/** Follow which chats have a request waiting; the listener is called right away. */
export function watchApprovalChats(listener: (chatKeys: Set<string>) => void): () => void {
  void ensureListening();
  const l: Listener = (all) => listener(new Set(all.map((r) => r.chatKey)));
  listeners.add(l);
  l([...pending.values()]);
  return () => listeners.delete(l);
}

export async function answer(
  invocationId: string,
  allow: boolean,
  reason?: string,
  remember?: Remember,
): Promise<void> {
  const request = pending.get(invocationId);
  pending.delete(invocationId);
  notify();
  try {
    await answerToolApproval(invocationId, allow, reason, remember);
  } catch (e) {
    // Rust refused the answer (or couldn't save the choice) and still waits: show the prompt again.
    // A call that is gone has nothing to answer, so its prompt stays dropped.
    if (request && !String(e instanceof Error ? e.message : e).includes(GONE)) {
      pending.set(invocationId, request);
      notify();
    }
    throw e;
  }
}

/** The call ended (answered, cancelled, or the reply stopped): drop its prompt. */
export function settled(invocationId: string): void {
  if (pending.delete(invocationId)) notify();
}

export async function cancel(invocationId: string): Promise<void> {
  settled(invocationId);
  await cancelToolCall(invocationId);
}

/** For tests: forget everything, including the event listener. */
export function resetApprovals(): void {
  pending.clear();
  listeners.clear();
  listening = null;
}
