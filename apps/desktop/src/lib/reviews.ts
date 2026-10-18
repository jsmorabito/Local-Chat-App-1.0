// Answering Auto's review requests (task 7.2c). Rust holds a call the rules engine marked
// "needs review" and emits a request; the tool loop that made the call registers a reviewer for
// its invocation id, and this module runs it and sends the verdict back. A request nobody
// registered for (no reviewer set up, or a reply that already ended) is answered "ask", so the
// call goes to the user rather than waiting.
import { answerToolReview, onToolReview, type ReviewRequest } from "./backend";
import type { ReviewVerdict } from "./reviewer";

export type ReviewHandler = (request: ReviewRequest, signal: AbortSignal) => Promise<ReviewVerdict>;

const handlers = new Map<string, { run: ReviewHandler; abort: AbortController }>();
let listening: Promise<void> | null = null;

async function handle(request: ReviewRequest): Promise<void> {
  const entry = handlers.get(request.invocationId);
  let verdict: ReviewVerdict;
  if (!entry) {
    verdict = { decision: "ask", reason: "No reviewer is set up for this chat" };
  } else {
    try {
      verdict = await entry.run(request, entry.abort.signal);
    } catch {
      verdict = { decision: "ask", reason: "The reviewer couldn't be reached" };
    }
  }
  // The call may have been cancelled meanwhile; then Rust no longer waits, which is fine.
  await answerToolReview(request.invocationId, verdict.decision, verdict.reason).catch(() => {});
}

export function ensureReviewListening(): Promise<void> {
  listening ??= onToolReview((request) => void handle(request)).then(() => {});
  return listening;
}

/** Review calls made under `invocationId` with `run` until the returned function is called. */
export function registerReviewer(invocationId: string, run: ReviewHandler): () => void {
  const abort = new AbortController();
  handlers.set(invocationId, { run, abort });
  return () => {
    abort.abort();
    if (handlers.get(invocationId)?.abort === abort) handlers.delete(invocationId);
  };
}

/** For tests. */
export function resetReviews(): void {
  for (const h of handlers.values()) h.abort.abort();
  handlers.clear();
  listening = null;
}
