// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import TypingDots, { dotsOf, PATTERNS } from "./TypingDots.svelte";

describe("typing dots", () => {
  afterEach(() => cleanup());

  it("shows one of the figures and says the assistant is thinking", () => {
    const { container } = render(TypingDots);
    const status = screen.getByRole("status", { name: "Thinking" });
    expect(PATTERNS).toContain(status.getAttribute("data-pattern"));
    expect(container.querySelectorAll("circle").length).toBeGreaterThan(1);
  });

  it("can say what it is doing instead", () => {
    render(TypingDots, { label: "Running: search" });
    expect(screen.getByRole("status", { name: "Running: search" })).toBeTruthy();
  });

  it("draws each figure inside its box", () => {
    expect(dotsOf("seed")).toHaveLength(7);
    expect(dotsOf("hexagram")).toHaveLength(6);
    expect(dotsOf("tetractys")).toHaveLength(10);
    for (const p of PATTERNS) {
      for (const d of dotsOf(p)) {
        expect(Math.hypot(d.x, d.y)).toBeLessThanOrEqual(8.5);
      }
    }
    const { container } = render(TypingDots, { pattern: "vesica" });
    expect(container.querySelectorAll(".orbit").length).toBe(2);
  });
});
