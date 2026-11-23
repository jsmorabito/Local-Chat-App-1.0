// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import Thinking from "./Thinking.svelte";

describe("thinking indicator", () => {
  afterEach(() => cleanup());

  it("says the model is thinking and shows the four-frame horse", () => {
    const { container } = render(Thinking);
    expect(screen.getByRole("status", { name: "Thinking" })).toBeTruthy();
    expect(container.querySelectorAll("svg g").length).toBe(4);
    expect(container.querySelectorAll("svg animate").length).toBe(4);
  });

  it("can say what it is doing instead", () => {
    render(Thinking, { label: "Running: search" });
    expect(screen.getByRole("status", { name: "Running: search" })).toBeTruthy();
  });
});
