// How much a model can take, so a conversation is compacted before the server refuses it. The
// context window comes from the provider's model list when it reports one (llama.cpp, Anthropic,
// Google and some OpenAI-compatible servers do); the answer is kept for a while because asking is a
// network call.
import type { Provider } from "@local-chat/providers";

/** Compaction starts when the request would fill this much of the model's context. */
export const COMPACT_AT = 0.7;
/**
 * A rough size of a token in characters. English prose averages about 4; code, JSON and most other
 * languages come out lower, so this errs toward sending less.
 */
export const CHARS_PER_TOKEN = 3;
/** The messages are always allowed at least this much, whatever the model reports. */
export const MIN_MESSAGE_CHARS = 8_000;

const LOOKUP_TIMEOUT_MS = 3_000;
const KEEP_MS = 10 * 60 * 1000;

/** The characters of conversation that fit: 70% of the window, less the system text and tools. */
export function budgetFor(contextWindow: number | undefined, fixedChars: number): number | null {
  if (!contextWindow || !Number.isFinite(contextWindow) || contextWindow <= 0) return null;
  return Math.max(
    MIN_MESSAGE_CHARS,
    Math.floor(contextWindow * COMPACT_AT * CHARS_PER_TOKEN) - fixedChars,
  );
}

const known = new Map<string, { window: number | undefined; at: number }>();

/** The model's context window, or undefined when the provider doesn't say or can't be asked. */
export async function contextWindowOf(
  provider: Provider,
  providerId: string,
  model: string,
  now: number = Date.now(),
): Promise<number | undefined> {
  const key = `${providerId}\0${model}`;
  const hit = known.get(key);
  if (hit && now - hit.at < KEEP_MS) return hit.window;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    const models = await Promise.race([
      provider.listModels({ signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("timed out"));
        }, LOOKUP_TIMEOUT_MS);
      }),
    ]);
    const window = models.find((m) => m.id === model)?.contextWindow;
    known.set(key, { window, at: now });
    return window;
  } catch {
    // Not remembered: the next reply asks again.
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Forgets what was learned (tests). */
export function forgetContextWindows(): void {
  known.clear();
}
