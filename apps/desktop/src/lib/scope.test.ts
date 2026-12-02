import { describe, expect, it, vi } from "vitest";
import { createScope } from "./scope";

describe("createScope", () => {
  it("stops everything on dispose, newest first", () => {
    const order: number[] = [];
    const scope = createScope();
    scope.add(() => order.push(1));
    scope.add(() => order.push(2));
    scope.dispose();
    expect(order).toEqual([2, 1]);
  });

  it("disposes only once", () => {
    const stop = vi.fn();
    const scope = createScope();
    scope.add(stop);
    scope.dispose();
    scope.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(scope.disposed).toBe(true);
  });

  it("runs a stop function added after dispose right away", () => {
    const stop = vi.fn();
    const scope = createScope();
    scope.dispose();
    scope.add(stop);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("keeps a listener that arrives before dispose", async () => {
    const stop = vi.fn();
    const scope = createScope();
    scope.keep(Promise.resolve(stop));
    await Promise.resolve();
    expect(stop).not.toHaveBeenCalled();
    scope.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("stops a listener that arrives after dispose", async () => {
    const stop = vi.fn();
    let arrive: (fn: () => void) => void = () => {};
    const scope = createScope();
    scope.keep(new Promise<() => void>((resolve) => (arrive = resolve)));
    scope.dispose();
    arrive(stop);
    await Promise.resolve();
    await Promise.resolve();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("ignores a listener that fails to register", async () => {
    const scope = createScope();
    scope.keep(Promise.reject(new Error("no backend")));
    await new Promise((r) => setTimeout(r, 0));
    expect(() => scope.dispose()).not.toThrow();
  });

  it("keeps stopping the rest when one stop function throws, then throws the first error", () => {
    const after = vi.fn();
    const scope = createScope();
    scope.add(after);
    scope.add(() => {
      throw new Error("boom");
    });
    expect(() => scope.dispose()).toThrow("boom");
    expect(after).toHaveBeenCalledTimes(1);
  });
});
