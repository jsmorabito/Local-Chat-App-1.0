import type { Provider } from "@local-chat/providers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_MESSAGE_CHARS, budgetFor, contextWindowOf, forgetContextWindows } from "./modelLimits";

const provider = (list: Provider["listModels"]) => ({ listModels: list }) as unknown as Provider;

describe("how much of a model's window is used", () => {
  beforeEach(() => forgetContextWindows());

  it("is 70% of the window at 3 characters a token, less the system text and tools", () => {
    expect(budgetFor(100_000, 0)).toBe(210_000);
    expect(budgetFor(100_000, 5_000)).toBe(205_000);
  });

  it("never goes below the floor, and is unknown without a window", () => {
    expect(budgetFor(1_000, 0)).toBe(MIN_MESSAGE_CHARS);
    expect(budgetFor(100_000, 1_000_000)).toBe(MIN_MESSAGE_CHARS);
    expect(budgetFor(undefined, 0)).toBeNull();
    expect(budgetFor(0, 0)).toBeNull();
    expect(budgetFor(Number.NaN, 0)).toBeNull();
  });
});

describe("asking a provider for a model's window", () => {
  beforeEach(() => forgetContextWindows());

  it("finds the model's window and remembers it for a while", async () => {
    const list = vi.fn(async () => [{ id: "a" }, { id: "m", contextWindow: 8192 }]);
    const p = provider(list);
    expect(await contextWindowOf(p, "p1", "m", 0)).toBe(8192);
    expect(await contextWindowOf(p, "p1", "m", 60_000)).toBe(8192);
    expect(list).toHaveBeenCalledTimes(1);
    // Asked again once it is old, since a local server may have been restarted with more room.
    await contextWindowOf(p, "p1", "m", 11 * 60_000);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("remembers that a model reports no window, but not a failed ask", async () => {
    const none = vi.fn(async () => [{ id: "m" }]);
    expect(await contextWindowOf(provider(none), "p1", "m", 0)).toBeUndefined();
    await contextWindowOf(provider(none), "p1", "m", 1);
    expect(none).toHaveBeenCalledTimes(1);

    const fails = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await contextWindowOf(provider(fails), "p2", "m", 0)).toBeUndefined();
    await contextWindowOf(provider(fails), "p2", "m", 1);
    expect(fails).toHaveBeenCalledTimes(2);
  });
});
