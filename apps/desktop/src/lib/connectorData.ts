// How the floating window's Tasks and Calendar views reach your connectors. Any connector you've
// connected that offers one of their tools is used (Rust's `floating.rs` lists the tools and
// refuses anything else), so there is nothing to set up beyond connecting it.
import { floatingSources, floatingToolCall, type WidgetTool } from "./backend";

/** What the connectors offer right now. */
export async function sourcesOf(): Promise<WidgetTool[]> {
  return floatingSources();
}

/** Runs one tool. A refusal or failure throws with the reason. */
export async function callTool(connection: string, tool: string, args: unknown): Promise<unknown> {
  const outcome = await floatingToolCall(connection, tool, args);
  if (outcome.status !== "ok") {
    throw new Error(outcome.reason ?? outcome.result ?? `The call ended: ${outcome.status}`);
  }
  const text = outcome.result ?? "";
  try {
    return JSON.parse(text);
  } catch {
    return text;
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
