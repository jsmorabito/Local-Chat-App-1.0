// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetOld, keepShown, lastShown } from "./homeCache";

describe("what Home last showed", () => {
  beforeEach(() => {
    localStorage.clear();
    location.hash = "#/home";
  });
  afterEach(() => {
    vi.useRealTimers();
    location.hash = "";
  });

  it("comes back as it was, dates included", () => {
    const value = { tasks: [{ title: "Ship it", due: new Date(2026, 11, 29), done: null }] };
    keepShown("tasks", value);
    expect(lastShown("tasks")).toEqual(value);
  });

  it("is only kept and read on Home", () => {
    keepShown("tasks", [1]);
    location.hash = "#/";
    expect(lastShown("tasks")).toBeNull();
    keepShown("other", [2]);
    location.hash = "#/home";
    expect(lastShown("other")).toBeNull();
  });

  it("is left out and removed after a week", () => {
    vi.useFakeTimers();
    keepShown("tasks", [1]);
    vi.advanceTimersByTime(8 * 24 * 60 * 60 * 1000);
    expect(lastShown("tasks")).toBeNull();
    forgetOld();
    expect(localStorage.length).toBe(0);
  });
});
