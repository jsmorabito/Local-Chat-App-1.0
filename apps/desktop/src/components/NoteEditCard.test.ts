// @vitest-environment jsdom
// A change the side chat suggests, with an Apply button.
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import NoteEditCard from "./NoteEditCard.svelte";

afterEach(cleanup);

describe("note edit card", () => {
  it("says what it does, shows all of the text, and applies once", async () => {
    const onapply = vi.fn(() => "done" as const);
    const long = "x".repeat(200);
    render(NoteEditCard, {
      edit: { find: "call the bank", replace: `~~call the bank~~` },
      onapply,
    });
    expect(screen.getByText("Cross out")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Apply" }));
    expect(onapply).toHaveBeenCalledOnce();
    expect(screen.getByRole("status").textContent).toBe("Done");
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    cleanup();
    render(NoteEditCard, { edit: { find: "a", replace: long }, onapply });
    expect(screen.getByText(long, { exact: false })).toBeTruthy();
  });

  it("explains when the text is gone, repeated, or already changed", async () => {
    const user = userEvent.setup();
    for (const [result, words] of [
      ["missing", /isn't in the note/],
      ["ambiguous", /more than once/],
    ] as const) {
      const onapply = vi.fn(() => result);
      render(NoteEditCard, { edit: { find: "a", replace: "" }, onapply });
      await user.click(screen.getByRole("button", { name: "Apply" }));
      expect(screen.getByRole("alert").textContent).toMatch(words);
      cleanup();
    }
    render(NoteEditCard, { edit: { find: "a", replace: "~~a~~" }, onapply: () => "already" });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByRole("status").textContent).toBe("Already done");
  });
});
