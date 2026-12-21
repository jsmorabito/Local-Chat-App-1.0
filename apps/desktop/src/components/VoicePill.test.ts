// @vitest-environment jsdom
// The dictation pill: a waveform while you talk, dots while the words are written, a tick once
// they are typed.
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import VoicePill from "./VoicePill.svelte";

describe("dictation pill", () => {
  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
  });

  it("follows the recording from listening to typed", async () => {
    const fs = fakeFs();
    const { container } = render(VoicePill);
    await fs.listening("voice-state");
    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Listening");
    expect(container.querySelector(".wave")).not.toBeNull();

    await emit("voice-level", 1);
    await waitFor(() => {
      const bars = [...container.querySelectorAll<HTMLElement>(".wave i")];
      expect(bars.at(-1)?.style.height).toContain("1 *");
    });

    await emit("voice-state", { state: "transcribing", detail: null });
    await waitFor(() => expect(container.querySelector(".dots")).not.toBeNull());
    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Transcribing");

    await emit("voice-state", { state: "idle", detail: "typed" });
    await waitFor(() => expect(container.querySelector(".voice-tick")).not.toBeNull());
    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Typed");
  });
});
