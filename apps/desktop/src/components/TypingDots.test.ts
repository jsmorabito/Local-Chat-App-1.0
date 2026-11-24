// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import TypingDots from "./TypingDots.svelte";

describe("typing dots", () => {
  afterEach(() => cleanup());

  it("shows three dots and says the assistant is thinking", () => {
    const { container } = render(TypingDots);
    expect(screen.getByRole("status", { name: "Thinking" })).toBeTruthy();
    expect(container.querySelectorAll("i").length).toBe(3);
  });

  it("can say what it is doing instead", () => {
    render(TypingDots, { label: "Running: search" });
    expect(screen.getByRole("status", { name: "Running: search" })).toBeTruthy();
  });
});
