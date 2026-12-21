import { describe, expect, it } from "vitest";
import { ProviderError } from "./errors.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import { retryDelay, withRetry } from "./retry.js";
import { collect } from "./stream.js";
import { fakeFetch } from "./test-support/fake-fetch.js";
import type { StreamEvent } from "./types.js";

const noWait = async () => {};
const busy = (retryAfterMs?: number) =>
  new ProviderError("rate_limit", "slow down", { provider: "x", status: 429, retryAfterMs });

async function run(
  attempts: (() => AsyncGenerator<StreamEvent>)[],
  options: Parameters<typeof withRetry>[2] = {},
) {
  let i = 0;
  const seen: StreamEvent[] = [];
  const open = () => attempts[Math.min(i++, attempts.length - 1)]!();
  for await (const e of withRetry(open, undefined, {
    sleep: noWait,
    random: () => 0.5,
    ...options,
  }))
    seen.push(e);
  return { seen, tries: i };
}

const ok = async function* (): AsyncGenerator<StreamEvent> {
  yield { type: "text", text: "hi" };
  yield { type: "done", stopReason: "end" };
};
const fails = (error: Error) =>
  // eslint-disable-next-line require-yield -- fails before it can yield anything
  async function* (): AsyncGenerator<StreamEvent> {
    throw error;
  };

describe("retryDelay", () => {
  it("doubles, with a little variation", () => {
    const e = busy();
    expect(retryDelay(e, 1, { random: () => 0.5 })).toBe(2000);
    expect(retryDelay(e, 2, { random: () => 0.5 })).toBe(4000);
    expect(retryDelay(e, 3, { random: () => 0.5 })).toBe(8000);
    expect(retryDelay(e, 1, { random: () => 0 })).toBe(1600);
  });
  it("caps the wait", () => {
    expect(retryDelay(busy(), 10, { random: () => 0.5, maxDelayMs: 5000 })).toBe(5000);
  });
  it("follows Retry-After, and gives up on a very long one", () => {
    expect(retryDelay(busy(7000), 1)).toBe(7000);
    expect(retryDelay(busy(3_600_000), 1)).toBeNull();
  });
});

describe("withRetry", () => {
  it("tries again after a busy error and says so", async () => {
    const { seen, tries } = await run([fails(busy(1500)), ok]);
    expect(tries).toBe(2);
    expect(seen[0]).toMatchObject({
      type: "retry",
      kind: "rate_limit",
      attempt: 1,
      max: 3,
      delayMs: 1500,
    });
    expect(seen.at(-1)).toEqual({ type: "done", stopReason: "end" });
  });

  it("gives up after the most retries and throws the error", async () => {
    await expect(run([fails(busy())], { maxRetries: 2 })).rejects.toMatchObject({
      kind: "rate_limit",
    });
  });

  it("does not retry an error that retrying can't fix", async () => {
    const bad = new ProviderError("auth", "bad key", { provider: "x", status: 401 });
    let tries = 0;
    const open = () => {
      tries++;
      return fails(bad)();
    };
    await expect(collect(withRetry(open, undefined, { sleep: noWait }))).rejects.toBe(bad);
    expect(tries).toBe(1);
  });

  it("does not retry once the reply has started", async () => {
    const midway = async function* (): AsyncGenerator<StreamEvent> {
      yield { type: "text", text: "Par" };
      throw busy();
    };
    let tries = 0;
    const open = () => (tries++, midway());
    await expect(collect(withRetry(open, undefined, { sleep: noWait }))).rejects.toBeInstanceOf(
      ProviderError,
    );
    expect(tries).toBe(1);
  });

  it("stops waiting when the request is cancelled", async () => {
    const controller = new AbortController();
    let tries = 0;
    const open = () => (tries++, fails(busy())());
    const events: StreamEvent[] = [];
    for await (const e of withRetry(open, controller.signal, {
      sleep: async () => controller.abort(),
    }))
      events.push(e);
    expect(tries).toBe(1);
    expect(events.map((e) => e.type)).toEqual(["retry"]);
  });

  it("tries an unreachable server once more, quickly", async () => {
    const down = new ProviderError("network", "fetch failed", { provider: "x" });
    const waits: number[] = [];
    await expect(
      run([fails(down)], { sleep: async (ms) => void waits.push(ms) }),
    ).rejects.toMatchObject({ kind: "network" });
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeLessThanOrEqual(1500);
  });

  it("is off with `false`", async () => {
    await expect(collect(withRetry(fails(busy()), undefined, false))).rejects.toBeInstanceOf(
      ProviderError,
    );
  });
});

describe("a provider that retries", () => {
  const sse =
    'data: {"choices":[{"delta":{"content":"Hello"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

  it("waits out a 429 with Retry-After and then answers", async () => {
    const f = fakeFetch(
      { status: 429, body: '{"error":{"message":"busy"}}', headers: { "Retry-After": "1" } },
      { status: 503, body: "overloaded" },
      { body: sse },
    );
    const waits: number[] = [];
    const p = new OpenAICompatibleProvider({
      preset: "openai",
      fetch: f.fetch,
      retry: { sleep: async (ms) => void waits.push(ms), random: () => 0.5 },
    });
    const events: StreamEvent[] = [];
    for await (const e of p.stream({
      model: "gpt-4.1",
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    }))
      events.push(e);
    expect(waits).toEqual([1000, 4000]);
    expect(events.filter((e) => e.type === "retry")).toHaveLength(2);
    expect(events.some((e) => e.type === "text")).toBe(true);
    expect(f.requests).toHaveLength(3);
  });
});
