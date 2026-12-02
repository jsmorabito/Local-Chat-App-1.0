// @vitest-environment jsdom
// The floating chat: a browser of all your chats. Open one, search, start a new one, and take over
// a chat a quick action hands across.
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import FloatingChat from "./FloatingChat.svelte";

const SATURN = `---
type: Chat
title: "Saturn V stages"
created: "2026-11-01T09:00:00.000Z"
updated: "2026-11-01T09:00:00.000Z"
model: "gpt-4.1"
provider: "openai"
tags:
  - llm-chats
chat-format: 1
id: "id-saturn"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_a1b2c3d4","time":"2026-11-01T09:00:00.000Z"} -->
How many stages?

## Assistant

<!-- chat:msg {"id":"m_e5f6g7h8","time":"2026-11-01T09:00:04.000Z","model":"gpt-4.1","provider":"openai"} -->
Three.
`;
const TRIP = `---
type: Chat
title: "Trip planning"
created: "2026-11-01T09:00:00.000Z"
updated: "2026-11-01T09:00:00.000Z"
model: "gpt-4.1"
provider: "openai"
tags:
  - llm-chats
chat-format: 1
id: "id-trip"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_a1b2c3d4","time":"2026-11-01T09:00:00.000Z"} -->
Where to?

## Assistant

<!-- chat:msg {"id":"m_e5f6g7h8","time":"2026-11-01T09:00:04.000Z","model":"gpt-4.1","provider":"openai"} -->
Italy.
`;

describe("floating chat", () => {
  let fs: FakeFs;
  let hidden: number;
  let heights: number[];
  let opened: unknown[];
  let failOpen: boolean;
  let pins: boolean[];
  let readError: ((path: string) => string | undefined) | undefined;

  beforeEach(() => {
    // jsdom has no ResizeObserver; the window uses one to fit itself to its content.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    window.location.hash = "#/quick";
    hidden = 0;
    heights = [];
    opened = [];
    failOpen = false;
    pins = [];
    readError = undefined;
    localStorage.clear();
    fs = fakeFs(undefined, {
      readError: (path) => readError?.(path),
      extra: (cmd, args) => {
        if (cmd === "quick_hide") hidden++;
        else if (cmd === "quick_set_pinned") pins.push(args.pinned as boolean);
        else if (cmd === "quick_set_height") heights.push(args.height as number);
        else if (cmd === "open_in_main_window") {
          opened.push(args.chatKey);
          if (failOpen) throw "The main window isn't set up.";
        }
        return null;
      },
    });
    fs.files.set("lib-1/saturn.md", SATURN);
    fs.files.set("lib-1/trip.md", TRIP);
  });
  afterEach(async () => {
    cleanup();
    // Let listeners finish unregistering before the mocked IPC goes away.
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
    vi.unstubAllGlobals();
  });

  it("starts on a new chat and leaves its window the height you gave it", async () => {
    render(FloatingChat);
    expect(await screen.findByRole("textbox", { name: "Message" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose a chat" }).textContent).toContain("New chat");
    // The window is resized by dragging its edge, not fitted to what's in it.
    await new Promise((r) => setTimeout(r, 50));
    expect(heights).toEqual([]);
  });

  it("lists every chat, filters them, and opens one to continue it", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Choose a chat" }));
    const list = await screen.findByRole("listbox", { name: "Chats" });
    await waitFor(() => expect(list.textContent).toContain("Saturn V stages"));
    expect(list.textContent).toContain("Trip planning");
    await user.type(screen.getByRole("searchbox", { name: "Search chats" }), "saturn");
    expect(list.textContent).not.toContain("Trip planning");
    await user.click(screen.getByRole("option", { name: /Saturn V stages/ }));
    expect(await screen.findByText("Three.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose a chat" }).textContent).toContain(
      "Saturn V stages",
    );
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("stays pinned on top by default and remembers when you unpin it", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    const pin = await screen.findByRole("button", { name: "Pin" });
    expect(pin.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(pins).toEqual([true]));
    await user.click(pin);
    expect(pin.getAttribute("aria-pressed")).toBe("false");
    expect(pins).toEqual([true, false]);
    // Next launch it comes back unpinned.
    cleanup();
    render(FloatingChat);
    const again = await screen.findByRole("button", { name: "Pin" });
    expect(again.getAttribute("aria-pressed")).toBe("false");
    await waitFor(() => expect(pins).toEqual([true, false, false]));
  });

  it("closes when the model in it asks to, and not for the other window", async () => {
    render(FloatingChat);
    await fs.listening("quick-close-requested");
    await emit("quick-close-requested", "action");
    await new Promise((r) => setTimeout(r, 20));
    expect(hidden).toBe(0);
    await emit("quick-close-requested", "quick");
    await waitFor(() => expect(hidden).toBe(1));
  });

  it("opens the chat a quick action hands over", async () => {
    render(FloatingChat);
    await fs.listening("floating-open-chat");
    await emit("floating-open-chat", "lib-1/trip.md");
    expect(await screen.findByText("Italy.")).toBeTruthy();
  });

  it("starts a fresh chat from the New chat button", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await fs.listening("floating-open-chat");
    await emit("floating-open-chat", "lib-1/trip.md");
    await screen.findByText("Italy.");
    await user.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(screen.queryByText("Italy.")).toBeNull());
    expect(screen.getByRole("button", { name: "Choose a chat" }).textContent).toContain("New chat");
  });

  it("closes the list on Escape first, then the window", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Choose a chat" }));
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(hidden).toBe(0);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(hidden).toBe(1));
  });

  it("opens the chat in the main window", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await fs.listening("floating-open-chat");
    await emit("floating-open-chat", "lib-1/trip.md");
    await screen.findByText("Italy.");
    await user.click(screen.getByRole("button", { name: "Open in app" }));
    await waitFor(() => expect(opened).toEqual(["lib-1/trip.md"]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says why when the main window can't be opened, instead of doing nothing", async () => {
    failOpen = true;
    const user = userEvent.setup();
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Open in app" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't open the main window");
    expect(alert.textContent).toContain("The main window isn't set up.");
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves archived chats out of the list, as the sidebar does", async () => {
    const user = userEvent.setup();
    fs.files.set(
      "lib-1/old.md",
      SATURN.replace("Saturn V stages", "Old news").replace(
        "  - llm-chats",
        "  - llm-chats\n  - archived",
      ),
    );
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Choose a chat" }));
    const list = await screen.findByRole("listbox", { name: "Chats" });
    await waitFor(() => expect(list.textContent).toContain("Trip planning"));
    expect(list.textContent).not.toContain("Old news");
  });

  it("switches to notes, saves what you type as a Markdown file, and remembers the mode", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Notes" }));
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect((note as HTMLTextAreaElement).disabled).toBe(false));
    await user.type(note, "buy milk");
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Floating note.md")).toBe("buy milk"));
    expect(screen.getByText("8 characters")).toBeTruthy();
    expect(localStorage.getItem("floating-chat-mode")).toBe("notes");
    // The chat's own buttons give way to the note's.
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    // Notes aren't chats, so they stay out of the chat list.
    await user.click(screen.getByRole("button", { name: "Chat" }));
    await user.click(await screen.findByRole("button", { name: "Choose a chat" }));
    const list = await screen.findByRole("listbox", { name: "Chats" });
    await waitFor(() => expect(list.textContent).toContain("Trip planning"));
    expect(list.textContent).not.toContain("Floating note");
  });

  it("opens in the mode you left it and shows the note you wrote before", async () => {
    localStorage.setItem("floating-chat-mode", "notes");
    fs.files.set("lib-1/Notes/Floating note.md", "from last time");
    render(FloatingChat);
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect((note as HTMLTextAreaElement).value).toBe("from last time"));
  });

  it("keeps your edits below a newer copy when the note changed elsewhere", async () => {
    const user = userEvent.setup();
    localStorage.setItem("floating-chat-mode", "notes");
    fs.files.set("lib-1/Notes/Floating note.md", "one");
    render(FloatingChat);
    const note = (await screen.findByRole("textbox", { name: "Note" })) as HTMLTextAreaElement;
    await waitFor(() => expect(note.value).toBe("one"));
    fs.beforeNextWrite(() => fs.files.set("lib-1/Notes/Floating note.md", "one, from Obsidian"));
    await user.type(note, " two");
    await waitFor(() => expect(note.value).toBe("one, from Obsidian\n\n---\n\none two"));
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Floating note.md")).toBe(
        "one, from Obsidian\n\n---\n\none two",
      ),
    );
  });

  it("keeps text typed while a save was running when the note changed elsewhere", async () => {
    const user = userEvent.setup();
    localStorage.setItem("floating-chat-mode", "notes");
    fs.files.set("lib-1/Notes/Floating note.md", "one");
    render(FloatingChat);
    const note = (await screen.findByRole("textbox", { name: "Note" })) as HTMLTextAreaElement;
    await waitFor(() => expect(note.value).toBe("one"));
    fs.beforeNextWrite(() => {
      fs.files.set("lib-1/Notes/Floating note.md", "one, from Obsidian");
      // More typing lands while the write is in flight.
      note.value = "one two three";
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await user.type(note, " two");
    await waitFor(() => expect(note.value).toBe("one, from Obsidian\n\n---\n\none two three"));
  });

  it("leaves a note it can't read alone instead of writing a second copy", async () => {
    localStorage.setItem("floating-chat-mode", "notes");
    fs.files.set("lib-1/Notes/Floating note.md", "precious");
    readError = (path) => (path === "Notes/Floating note.md" ? "Permission denied" : undefined);
    render(FloatingChat);
    const alert = await screen.findByText(/Couldn't open the note/);
    expect(alert.textContent).toContain("Permission denied");
    const note = screen.getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement;
    expect(note.disabled).toBe(true);
    await new Promise((r) => setTimeout(r, 600));
    expect([...fs.files.keys()].filter((k) => k.includes("Floating note"))).toEqual([
      "lib-1/Notes/Floating note.md",
    ]);
  });

  it("shows the chat, not the note, when a chat is opened from elsewhere", async () => {
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    await screen.findByRole("textbox", { name: "Note" });
    await fs.listening("floating-open-chat");
    await emit("floating-open-chat", "lib-1/trip.md");
    expect(await screen.findByText("Italy.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Note" })).toBeNull();
    expect(localStorage.getItem("floating-chat-mode")).toBe("chat");
  });
});
