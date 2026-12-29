// How the floating window's Tasks and Calendar views reach your connectors. Any connector you've
// connected that offers one of their tools is used (Rust's `floating.rs` lists the tools and
// refuses anything else), so there is nothing to set up beyond connecting it.
import { floatingSources, floatingToolCall, type WidgetTool } from "./backend";

/** What the connectors offer right now. */
export async function sourcesOf(): Promise<WidgetTool[]> {
  return floatingSources();
}

/** The app's own answer when calls are coming faster than it allows (four at once, 20 a second). */
const TOO_FAST = /too fast/i;
const RETRIES = 4;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * How many calls this window has running at once. The app allows four for all its own views
 * together, so everything on Home takes turns here instead of being refused.
 */
const SLOTS = 3;
let running = 0;
const queue: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running < SLOTS) running++;
  // The one that finishes hands its place on.
  else await new Promise<void>((resolve) => queue.push(resolve));
  try {
    return await work();
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
}

/** Runs one tool. A refusal or failure throws with the reason; asking too fast waits and asks again. */
export async function callTool(connection: string, tool: string, args: unknown): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    // The call limit refuses by rejecting, not with an outcome: treat both the same.
    const outcome = await inTurn(() => floatingToolCall(connection, tool, args)).catch(
      (e: unknown) => ({
        status: "error" as const,
        reason: e instanceof Error ? e.message : String(e),
        result: undefined,
      }),
    );
    if (outcome.status === "ok") {
      const text = outcome.result ?? "";
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    }
    const reason = outcome.reason ?? outcome.result ?? `The call ended: ${outcome.status}`;
    if (attempt < RETRIES && TOO_FAST.test(reason)) {
      await wait(300 * (attempt + 1));
      continue;
    }
    throw new Error(reason);
  }
}

/**
 * Calls per second and calls at once are limited by the app (four at a time), so a view that asks
 * many connectors runs at most this many together.
 */
export const MAX_AT_ONCE = 3;

/** Runs `work` for every item, at most `limit` at a time. Each result is kept in order. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runner = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return results;
}
