// Trying a request again when the provider is busy or unreachable. A retry happens only before
// anything of the reply has arrived, so no text is ever repeated or lost.
import { ProviderError, type ProviderErrorKind } from "./errors.js";
import type { AbortSignalLike, StreamEvent } from "./types.js";

export interface RetryOptions {
  /** Most retries after the first try. Default 3. */
  maxRetries?: number;
  /** Wait before the first retry, doubled each time and varied a little. Default 2000. */
  baseDelayMs?: number;
  /** Longest wait between tries, unless the server asked for more with Retry-After. Default 30 000. */
  maxDelayMs?: number;
  /**
   * Longest Retry-After that is waited for. A longer one (an hour-long quota window, say) means
   * waiting is no use, so the error is thrown. Default 60 000.
   */
  maxRetryAfterMs?: number;
  /** Replaceable for tests. Resolves early when the signal aborts. */
  sleep?: (ms: number, signal?: AbortSignalLike) => Promise<void>;
  /** Replaceable for tests: a number from 0 up to 1. */
  random?: () => number;
}

/** Told to the caller before each wait, so the chat can say what is happening. */
export type RetryEvent = Extract<StreamEvent, { type: "retry" }>;

const DEFAULTS = { maxRetries: 3, baseDelayMs: 2000, maxDelayMs: 30_000, maxRetryAfterMs: 60_000 };

export function sleepUnlessAborted(ms: number, signal?: AbortSignalLike): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** How long to wait before retry number `attempt` (1 is the first), or null to give up. */
export function retryDelay(
  error: ProviderError,
  attempt: number,
  options: RetryOptions = {},
): number | null {
  const o = { ...DEFAULTS, ...options };
  if (error.retryAfterMs !== undefined) {
    return error.retryAfterMs <= o.maxRetryAfterMs ? error.retryAfterMs : null;
  }
  const grown = Math.min(o.maxDelayMs, o.baseDelayMs * 2 ** (attempt - 1));
  // 80% to 120% of the wait, so many clients don't all come back at the same moment.
  const jitter = 0.8 + 0.4 * (options.random ?? Math.random)();
  return Math.round(grown * jitter);
}

/**
 * Run `open` and pass on its events. If it fails with an error worth retrying (busy, rate limit,
 * network, timeout) before any of the reply has arrived, say so with a `retry` event, wait, and
 * start again. Anything else, and any failure after the reply has started, is thrown as it is.
 */
export async function* withRetry(
  open: () => AsyncIterable<StreamEvent>,
  signal?: AbortSignalLike,
  options: RetryOptions | false = {},
): AsyncGenerator<StreamEvent> {
  if (options === false) {
    yield* open();
    return;
  }
  const max = options.maxRetries ?? DEFAULTS.maxRetries;
  const sleep = options.sleep ?? sleepUnlessAborted;
  for (let attempt = 1; ; attempt++) {
    let started = false;
    try {
      for await (const event of open()) {
        if (event.type !== "model") started = true;
        yield event;
      }
      return;
    } catch (e) {
      if (started || signal?.aborted || !(e instanceof ProviderError) || !e.retryable) throw e;
      // A server that can't be reached is usually off or mistyped, not busy: one quick second try
      // catches a dropped connection without making a stopped local server look hung.
      const limit = e.kind === "network" ? Math.min(max, 1) : max;
      if (attempt > limit) throw e;
      let delayMs = retryDelay(e, attempt, options);
      if (delayMs === null) throw e;
      if (e.kind === "network") delayMs = Math.min(delayMs, 1500);
      yield retryEvent(e.kind, e.message, attempt, limit, delayMs);
      await sleep(delayMs, signal);
      if (signal?.aborted) return;
    }
  }
}

function retryEvent(
  kind: ProviderErrorKind,
  reason: string,
  attempt: number,
  max: number,
  delayMs: number,
): RetryEvent {
  return { type: "retry", kind, reason, attempt, max, delayMs };
}
