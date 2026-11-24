// @vitest-environment jsdom
// While dictating, the message box shows a live spectrum in place of the text.
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import Composer from "./Composer.svelte";

describe("message box while dictating", () => {
  afterEach(() => cleanup());

  it("shows the spectrum instead of the text field, with a Done button", async () => {
    const onVoiceStop = vi.fn();
    const { container } = render(Composer, {
      onSend: () => {},
      voiceLevels: [0, 0.2, 0.6, 1],
      onVoiceStop,
    });
    expect(screen.getByRole("img", { name: "Listening" })).toBeTruthy();
    expect(container.querySelectorAll(".spectrum rect").length).toBe(4);
    // The text field is tucked away and the send button gives way to Done.
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Done" }));
    expect(onVoiceStop).toHaveBeenCalledTimes(1);
  });

  it("is an ordinary message box when nobody is talking", () => {
    render(Composer, { onSend: () => {} });
    expect(screen.queryByRole("img", { name: "Listening" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
  });
});
