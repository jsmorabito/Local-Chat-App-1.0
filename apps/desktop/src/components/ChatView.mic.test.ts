// @vitest-environment jsdom
// The main window's mic button: dictation that goes into this window's message box, to edit
// or send, while the talk key's dictation keeps going to the quick window.
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/backend";
import { NEW_CHAT, clearDraft } from "../lib/drafts";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const PROVIDER = { id: "p1", label: "Test", preset: "openai", defaultModel: "gpt-4.1" };

describe("mic button in the main window", () => {
  let fs: FakeFs;
  const setup = (enabled = true) => {
    fs = fakeFs(undefined, {
      settings: {
        voice: { ...DEFAULT_SETTINGS.voice, enabled },
        providers: [PROVIDER] as never,
      },
      // The voice commands just start and stop the recording; what's heard comes as events.
      extra: (cmd) =>
        ["voice_start_main", "voice_stop", "voice_cancel"].includes(cmd) ? null : undefined,
    });
  };
  const called = (cmd: string) => fs.calls.filter((c) => c.cmd === cmd).length;

  afterEach(async () => {
    cleanup();
    clearDraft(NEW_CHAT);
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
  });

  it("listens, shows what's heard, and puts the finished text in the box", async () => {
    setup();
    const user = userEvent.setup();
    render(ChatView);
    await user.click(await screen.findByRole("button", { name: "Dictate" }));
    await waitFor(() => expect(called("voice_start_main")).toBe(1));
    expect(screen.getByRole("img", { name: "Listening" })).toBeTruthy();

    await fs.listening("voice-partial");
    await emit("voice-partial", { text: "book a" });
    await waitFor(() => expect(screen.getByText("book a")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(called("voice_stop")).toBe(1);
    await emit("voice-state", { state: "transcribing", detail: null });
    await emit("voice-main-transcript", { text: "Book a table for two." });
    await emit("voice-state", { state: "idle", detail: null });

    const box = (await screen.findByRole("textbox", { name: "Message" })) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("Book a table for two."));
    // Nothing was sent: it waits in the box.
    expect(called("write_chat")).toBe(0);
    expect(screen.getByRole("button", { name: "Dictate" })).toBeTruthy();
  });

  it("throws the recording away with Cancel", async () => {
    setup();
    const user = userEvent.setup();
    render(ChatView);
    await user.click(await screen.findByRole("button", { name: "Dictate" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(called("voice_cancel")).toBe(1);
    await fs.listening("voice-state");
    await emit("voice-state", { state: "idle", detail: "cancelled" });
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy());
  });

  it("says why when dictation fails", async () => {
    setup();
    const user = userEvent.setup();
    render(ChatView);
    await user.click(await screen.findByRole("button", { name: "Dictate" }));
    await fs.listening("voice-state");
    await emit("voice-state", {
      state: "error",
      detail: "Download a speech model in Settings › Voice first.",
    });
    expect(await screen.findByText(/Download a speech model/)).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
  });

  it("goes back to the box quietly when it heard nothing", async () => {
    setup();
    const user = userEvent.setup();
    render(ChatView);
    await user.click(await screen.findByRole("button", { name: "Dictate" }));
    await fs.listening("voice-state");
    await emit("voice-state", { state: "transcribing", detail: null });
    await emit("voice-state", { state: "idle", detail: "silence" });
    const box = (await screen.findByRole("textbox", { name: "Message" })) as HTMLTextAreaElement;
    expect(box.value).toBe("");
    expect(screen.queryByText(/hear/i)).toBeNull();
  });

  it("drops a transcript in a chat that didn't start the dictation", async () => {
    setup();
    render(ChatView);
    await screen.findByRole("button", { name: "Dictate" });
    await fs.listening("voice-main-transcript");
    // As if another chat's dictation finished after you switched here.
    await emit("voice-main-transcript", { text: "meant for the other chat" });
    await new Promise((r) => setTimeout(r, 20));
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  it("ignores the talk key's dictation, which goes to the quick window", async () => {
    setup();
    render(ChatView);
    await screen.findByRole("button", { name: "Dictate" });
    await fs.listening("voice-state");
    await emit("voice-state", { state: "listening", detail: null });
    await emit("voice-transcript", { text: "for the quick window" });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("img", { name: "Listening" })).toBeNull();
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  it("follows the talk key's dictation while the window has focus", async () => {
    setup();
    render(ChatView);
    await screen.findByRole("button", { name: "Dictate" });
    await fs.listening("voice-main-key");
    // The backend sends this before the recording's events when the main window had focus.
    await emit("voice-main-key", null);
    await waitFor(() => expect(screen.getByRole("img", { name: "Listening" })).toBeTruthy());
    await emit("voice-state", { state: "listening", detail: null });
    await emit("voice-state", { state: "transcribing", detail: null });
    await emit("voice-main-transcript", { text: "Said while holding the key." });
    await emit("voice-state", { state: "idle", detail: null });

    const box = (await screen.findByRole("textbox", { name: "Message" })) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("Said while holding the key."));
    expect(called("voice_start_main")).toBe(0);
    expect(called("write_chat")).toBe(0);
  });

  it("tells the backend while the message box has the keyboard", async () => {
    setup();
    render(ChatView);
    const box = await screen.findByRole("textbox", { name: "Message" });
    const focusCalls = () =>
      fs.calls.filter((c) => c.cmd === "voice_main_input_focus").map((c) => c.args.focused);
    box.focus();
    await waitFor(() => expect(focusCalls()).toEqual([true]));
    box.blur();
    await waitFor(() => expect(focusCalls()).toEqual([true, false]));
  });

  it("keeps the keyboard through dictation and takes it back after", async () => {
    setup();
    render(ChatView);
    const box = await screen.findByRole("textbox", { name: "Message" });
    box.focus();
    await fs.listening("voice-main-key");
    await emit("voice-main-key", null);
    await waitFor(() => expect(screen.getByRole("img", { name: "Listening" })).toBeTruthy());
    await emit("voice-state", { state: "idle", detail: "cancelled" });
    const after = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(document.activeElement).toBe(after));
    // Hidden while listening, but never reported as losing the keyboard.
    expect(
      fs.calls.filter((c) => c.cmd === "voice_main_input_focus").map((c) => c.args.focused),
    ).toEqual([true]);
  });

  it("leaves the keyboard where you moved it during dictation", async () => {
    setup();
    render(ChatView);
    const box = await screen.findByRole("textbox", { name: "Message" });
    box.focus();
    await fs.listening("voice-main-key");
    await emit("voice-main-key", null);
    await waitFor(() => expect(screen.getByRole("img", { name: "Listening" })).toBeTruthy());
    // You click into another field while it listens.
    const other = document.createElement("input");
    document.body.append(other);
    other.focus();
    await emit("voice-state", { state: "idle", detail: "cancelled" });
    await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() =>
      expect(
        fs.calls.filter((c) => c.cmd === "voice_main_input_focus").map((c) => c.args.focused),
      ).toEqual([true, false]),
    );
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("has no mic button when dictation is off", async () => {
    setup(false);
    render(ChatView);
    await screen.findByRole("textbox", { name: "Message" });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
  });
});
