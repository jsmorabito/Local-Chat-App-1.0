// @vitest-environment jsdom
// The quick action window: a spoken request is sent as its own chat, the reply and any approval
// show here, and you either end it or carry on in the floating chat.
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/backend";
import { NEW_CHAT, clearDraft } from "../lib/drafts";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import ActionWindow from "./ActionWindow.svelte";

describe("quick action window", () => {
  let fs: FakeFs;
  let hidden: number;
  let continued: unknown[];
  let expanded: boolean[];

  const PROVIDER = { id: "p1", label: "Test", preset: "openai", defaultModel: "gpt-4.1" };

  function setup(
    autoSend: boolean,
    providers: object[] = [PROVIDER],
    voice: Partial<typeof DEFAULT_SETTINGS.voice> = {},
  ) {
    fs = fakeFs(undefined, {
      settings: {
        voice: { ...DEFAULT_SETTINGS.voice, autoSend, ...voice },
        providers: providers as never,
      },
      extra: (cmd, args) => {
        if (cmd === "quick_hide") hidden++;
        else if (cmd === "continue_in_floating") continued.push(args.chatKey);
        else if (cmd === "quick_set_expanded") expanded.push(args.expanded as boolean);
        else if (cmd === "provider_request") throw new Error("no provider");
        return null;
      },
    });
  }

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    window.location.hash = "#/action";
    hidden = 0;
    continued = [];
    expanded = [];
  });
  afterEach(async () => {
    cleanup();
    // A request that couldn't be sent is kept as a draft; don't carry it into the next test.
    clearDraft(NEW_CHAT);
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
    vi.unstubAllGlobals();
  });

  it("sends a question typed on Home, even with auto-send off", async () => {
    setup(false);
    render(ActionWindow);
    await fs.listening("quick-ask");
    await emit("quick-ask", "What is due today?");
    expect(await screen.findByText("What is due today?", { selector: "p" })).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("");
  });

  it("adds a typed follow-up to the open chat", async () => {
    setup(true);
    render(ActionWindow);
    await fs.listening("quick-ask");
    await emit("quick-ask", "Create a task");
    await screen.findByText("Create a task", { selector: "p" });
    // The first reply has ended (this provider only fails) before the next question.
    await screen.findByText(/Couldn't reach/);
    await emit("quick-ask", "Put it under Growth");
    expect(await screen.findByText("Put it under Growth", { selector: "p" })).toBeTruthy();
    // Both are in the one chat.
    expect(screen.getByText("Create a task", { selector: "p" })).toBeTruthy();
  });

  it("shows what the microphone is doing", async () => {
    setup(true);
    render(ActionWindow);
    await fs.listening("voice-state");
    expect(screen.getByRole("status").textContent).toBe("Quick action");
    await emit("voice-state", { state: "listening", detail: "latched" });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(/tap the key again/),
    );
    await emit("voice-state", { state: "transcribing", detail: null });
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Transcribing/));
  });

  it("shows the words as they're heard, then drops them for the finished text", async () => {
    setup(true);
    const { container } = render(ActionWindow);
    await fs.listening("voice-partial");
    await emit("voice-state", { state: "listening", detail: null });
    await emit("voice-partial", { text: "Create a" });
    await waitFor(() =>
      expect(container.querySelector(".card .live em")?.textContent).toBe("Create a"),
    );
    await emit("voice-partial", { text: "Create a task" });
    await waitFor(() =>
      expect(container.querySelector(".card .live em")?.textContent).toBe("Create a task"),
    );
    // Still shown while the final text is worked out; a late preview after that is ignored.
    await emit("voice-state", { state: "transcribing", detail: null });
    await emit("voice-partial", { text: "Create a task for" });
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector(".card .live em")?.textContent).toBe("Create a task");
    await emit("voice-state", { state: "idle", detail: "silence" });
    await waitFor(() => expect(container.querySelector(".card .live")).toBeNull());
  });

  it("sends a spoken request right away as a tagged chat, then offers the two endings", async () => {
    setup(true);
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await emit("voice-transcript", { text: "Create a task for the launch project" });
    await waitFor(() => expect(fs.files.size).toBe(1));
    const [text] = [...fs.files.values()];
    expect(text).toContain("Create a task for the launch project");
    expect(text).toContain("quick-action");
    // Once it is sent, the way into the floating chat appears, with a message box left for a reply.
    expect(await screen.findByRole("button", { name: "Continue in floating chat" })).toBeTruthy();
    expect(await screen.findByRole("textbox", { name: "Message" })).toBeTruthy();
    // The provider pickers don't come back for a reply.
    expect(screen.queryByRole("combobox", { name: "Provider" })).toBeNull();
  });

  it("turns resizable once a request is made, and back to a fitted card when it ends", async () => {
    setup(true);
    render(ActionWindow);
    await fs.listening("voice-transcript");
    // The listening card fits its content.
    await waitFor(() => expect(expanded).toEqual([false]));
    await emit("voice-transcript", { text: "Create a task" });
    // The chat keeps the height you drag the window to.
    await waitFor(() => expect(expanded.at(-1)).toBe(true));
    const carryOn = await screen.findByRole("button", { name: "Continue in floating chat" });
    await waitFor(() => expect((carryOn as HTMLButtonElement).disabled).toBe(false));
    await userEvent.setup().click(carryOn);
    await waitFor(() => expect(expanded.at(-1)).toBe(false));
  });

  it("switches card and chat in order when a request is ended right away", async () => {
    setup(true);
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await waitFor(() => expect(expanded).toEqual([false]));
    await emit("voice-transcript", { text: "Create a task" });
    await userEvent.setup().keyboard("{Escape}");
    await waitFor(() => expect(expanded).toEqual([false, true, false]));
  });

  it("closes when the model asks to, and starts the next action clean", async () => {
    setup(true);
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await emit("voice-transcript", { text: "Create a task" });
    const carryOn = await screen.findByRole("button", { name: "Continue in floating chat" });
    await waitFor(() => expect((carryOn as HTMLButtonElement).disabled).toBe(false));
    await emit("quick-close-requested", "quick");
    await new Promise((r) => setTimeout(r, 20));
    expect(hidden).toBe(0);
    await emit("quick-close-requested", "action");
    await waitFor(() => expect(hidden).toBe(1));
    // Back to the listening card for the next action.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Continue in floating chat" })).toBeNull(),
    );
    expect(screen.getByRole("status").textContent).toBe("Quick action");
  });

  it("sends what's typed in the box along with a spoken reply, as the box showed it", async () => {
    setup(true);
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await emit("voice-transcript", { text: "Create a task" });
    await waitFor(() => expect(fs.files.size).toBe(1));
    const carryOn = await screen.findByRole("button", { name: "Continue in floating chat" });
    await waitFor(() => expect((carryOn as HTMLButtonElement).disabled).toBe(false));
    await userEvent.setup().type(screen.getByRole("textbox", { name: "Message" }), "Also:");
    await emit("voice-transcript", { text: "put it under Growth" });
    await waitFor(() => expect([...fs.files.values()][0]).toContain("Also: put it under Growth"));
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  it("sends a spoken reply into the same chat instead of starting another", async () => {
    setup(true);
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await emit("voice-transcript", { text: "Create a task" });
    await waitFor(() => expect(fs.files.size).toBe(1));
    const carryOn = await screen.findByRole("button", { name: "Continue in floating chat" });
    await waitFor(() => expect((carryOn as HTMLButtonElement).disabled).toBe(false));
    await emit("voice-transcript", { text: "Put it under Growth" });
    await waitFor(() => expect([...fs.files.values()][0]).toContain("Put it under Growth"));
    expect(fs.files.size).toBe(1);
  });

  it("starts on the provider and model chosen for quick actions, not the first provider", async () => {
    setup(
      true,
      [PROVIDER, { id: "p2", label: "Other", preset: "openai", defaultModel: "gpt-4.1" }],
      {
        actionProvider: "p2",
        actionModel: "gpt-5-mini",
      },
    );
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await emit("voice-transcript", { text: "Add milk to the list" });
    await waitFor(() => expect(fs.files.size).toBe(1));
    const [text] = [...fs.files.values()];
    // The chat records the provider and model it was answered with.
    await waitFor(() => expect([...fs.files.values()][0]).toContain('provider: "p2"'));
    expect([...fs.files.values()][0]).toContain('model: "gpt-5-mini"');
    expect(text).toContain("Add milk to the list");
  });

  it("hands the chat to the floating chat", async () => {
    setup(true);
    const user = userEvent.setup();
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await emit("voice-transcript", { text: "Remind me to call Sam" });
    const carryOn = await screen.findByRole("button", { name: "Continue in floating chat" });
    await waitFor(() => expect((carryOn as HTMLButtonElement).disabled).toBe(false));
    await user.click(carryOn);
    await waitFor(() => expect(continued.length).toBe(1));
    expect(String(continued[0])).toMatch(/^lib-1\/.+\.md$/);
  });

  it("ends the chat with Escape, closing the window and keeping the file", async () => {
    setup(true);
    const user = userEvent.setup();
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await emit("voice-transcript", { text: "Add milk to the list" });
    await waitFor(() => expect(fs.files.size).toBe(1));
    await screen.findByRole("button", { name: "Continue in floating chat" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(hidden).toBe(1));
    expect(fs.files.size).toBe(1);
  });

  it("doesn't send when there is no model to answer, and says so where you can see it", async () => {
    // A provider with no default model: nothing is created, the words stay in the box, and the
    // message says what to do (it used to be lost when the window moved on to the new chat).
    setup(true, [{ id: "p1", label: "Test", preset: "openai" }]);
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await screen.findByRole("textbox", { name: "Message", hidden: true });
    await emit("voice-transcript", { text: "Create a test task" });
    expect(await screen.findByText(/Choose a model for Test/)).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe(
        "Create a test task",
      ),
    );
    expect(fs.files.size).toBe(0);
  });

  it("says when no provider is set up at all", async () => {
    setup(true, []);
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await screen.findByRole("textbox", { name: "Message", hidden: true });
    await emit("voice-transcript", { text: "Create a test task" });
    expect(await screen.findByText(/Add a provider in Settings/)).toBeTruthy();
    expect(fs.files.size).toBe(0);
  });

  it("shows the words first, without sending, when auto-send is off", async () => {
    setup(false);
    render(ActionWindow);
    await fs.listening("voice-transcript");
    await screen.findByRole("textbox", { name: "Message", hidden: true });
    await emit("voice-transcript", { text: "Check the build" });
    // Each spoken request gets a fresh chat view, so look the box up again.
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe(
        "Check the build",
      ),
    );
    expect(fs.files.size).toBe(0);
  });

  it("closes itself after a tap or silence when there is nothing to show", async () => {
    setup(true);
    render(ActionWindow);
    await fs.listening("voice-state");
    await emit("voice-state", { state: "idle", detail: "too-short" });
    await waitFor(() => expect(hidden).toBe(1));
  });

  it("closes on Escape", async () => {
    setup(true);
    const user = userEvent.setup();
    render(ActionWindow);
    // The chat is mounted but hidden until something is asked.
    await screen.findByRole("textbox", { name: "Message", hidden: true });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(hidden).toBe(1));
  });

  it("holds a typed question until the reply being written ends", async () => {
    let finish = () => {};
    fs = fakeFs(undefined, {
      settings: { providers: [PROVIDER] as never },
      // The reply runs until the test ends it.
      extra: (cmd) =>
        cmd === "provider_request"
          ? new Promise((_, reject) => (finish = () => reject(new Error("over"))))
          : null,
    });
    render(ActionWindow);
    await fs.listening("quick-ask");
    await emit("quick-ask", "Create a task");
    await screen.findByRole("button", { name: /stop/i });
    await emit("quick-ask", "What is due today?");
    expect(await screen.findByText("What is due today?")).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("");

    // Ending the action stops the reply, so nothing is left running.
    await userEvent.keyboard("{Escape}");
    finish();
  });
});
