// @vitest-environment jsdom
// The floating chat: a browser of all your chats. Open one, search, start a new one, and take over
// a chat a quick action hands across.
import { readFileSync } from "node:fs";
import { EditorView } from "@codemirror/view";
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within, fireEvent } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import FloatingChat from "./FloatingChat.svelte";

/** Picks a view from the view menu. */
const view = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(await screen.findByRole("button", { name: "View" }));
  await user.click(screen.getByRole("menuitemradio", { name: new RegExp(name) }));
};
const editorOf = (note: HTMLElement) =>
  EditorView.findFromDOM(note.closest(".cm-editor") as HTMLElement)!;
const noteText = (note: HTMLElement) => editorOf(note).state.doc.toString();
/** Types at the end of the note, as an edit (not a reload). */
const typeInto = (note: HTMLElement, text: string) => {
  const view = editorOf(note);
  view.dispatch({
    changes: { from: view.state.doc.length, insert: text },
    userEvent: "input.type",
  });
};
const replaceNote = (note: HTMLElement, text: string) => {
  const view = editorOf(note);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    userEvent: "input.type",
  });
};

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
  let readError: ((path: string) => string | undefined) | undefined;
  let vaults: unknown[];
  let taskTools: unknown[];
  let created: { vault: unknown; name: unknown }[];
  let noteFocus: boolean[];
  let noteOpen: boolean[];
  let apps: { name: string; path: string }[];
  let appQueries: string[];
  let launched: string[];
  let failLaunch: boolean;
  let holdAppsFor: string | null;
  let releaseApps: () => void;

  beforeEach(() => {
    // jsdom has no ResizeObserver; the window uses one to fit itself to its content.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    // jsdom has no layout, which the note editor asks about when it measures text.
    const none = { length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] };
    const box = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    Range.prototype.getClientRects = () => none as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => ({ ...box, toJSON: () => box }) as DOMRect;
    window.location.hash = "#/quick";
    hidden = 0;
    heights = [];
    opened = [];
    failOpen = false;
    readError = undefined;
    vaults = [];
    taskTools = [];
    created = [];
    noteFocus = [];
    noteOpen = [];
    apps = [];
    appQueries = [];
    launched = [];
    failLaunch = false;
    holdAppsFor = null;
    releaseApps = () => {};
    localStorage.clear();
    fs = fakeFs(undefined, {
      readError: (path) => readError?.(path),
      extra: (cmd, args) => {
        if (cmd === "search_apps" && String(args.query).toLowerCase() === holdAppsFor) {
          appQueries.push(args.query as string);
          const q = String(args.query).toLowerCase();
          return new Promise((done) => {
            releaseApps = () => done(apps.filter((a) => a.name.toLowerCase().includes(q)));
          });
        }
        if (cmd === "quick_hide") hidden++;
        else if (cmd === "voice_note_focus") noteFocus.push(args.focused as boolean);
        else if (cmd === "voice_note_open") noteOpen.push(args.open as boolean);
        else if (cmd === "quick_set_height") heights.push(args.height as number);
        else if (cmd === "floating_sources") return taskTools;
        else if (cmd === "search_apps") {
          appQueries.push(args.query as string);
          const q = String(args.query).toLowerCase();
          return apps.filter((a) => a.name.toLowerCase().includes(q));
        } else if (cmd === "open_app") {
          if (failLaunch) throw "That app isn't installed";
          launched.push(args.path as string);
        } else if (cmd === "obsidian_vaults") return vaults;
        else if (cmd === "obsidian_notes")
          return args.vault === "v1" ? ["Ideas/Rocket.md", "Todo.md"] : [];
        else if (cmd === "obsidian_create_note") {
          created.push({ vault: args.vault, name: args.name });
          const path = `Inbox/${String(args.name)}.md`;
          fs.files.set(`obsidian:${String(args.vault)}/${path}`, "");
          return path;
        } else if (cmd === "open_in_main_window") {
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

  it("walks the chat list with the arrow keys and opens the highlighted chat with Enter", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Choose a chat" }));
    await screen.findByRole("option", { name: /Saturn V stages/ });
    const search = screen.getByRole("searchbox", { name: "Search chats" });
    expect(document.activeElement).toBe(search);
    const selected = () =>
      screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true");
    // A new chat comes first.
    expect(selected()?.textContent).toContain("New chat");
    await user.type(search, "saturn");
    // Typing puts the highlight back on the first row; down moves to the match.
    await user.keyboard("{ArrowDown}");
    expect(selected()?.textContent).toContain("Saturn V stages");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Three.")).toBeTruthy();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("has no pin: the window always floats, and tells the app nothing about it", async () => {
    render(FloatingChat);
    await screen.findByRole("button", { name: "View" });
    expect(screen.queryByRole("button", { name: "Pin" })).toBeNull();
    expect(fs.calls.some((c) => c.cmd === "quick_set_pinned")).toBe(false);
  });

  describe("the view menu", () => {
    it("is one button instead of a button per view, and lists the seven views", async () => {
      const user = userEvent.setup();
      render(FloatingChat);
      const button = await screen.findByRole("button", { name: "View" });
      for (const name of ["Chat", "Notes", "Tasks", "Calendar", "Canvas", "Browser", "Checklist"]) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
      expect(button.getAttribute("aria-expanded")).toBe("false");
      await user.click(button);
      const items = screen.getAllByRole("menuitemradio");
      expect(items.map((i) => i.textContent?.replace(/\s+/g, " ").trim())).toEqual([
        "Chat ⌘1",
        "Notes ⌘2",
        "Tasks ⌘3",
        "Calendar ⌘4",
        "Canvas ⌘5",
        "Browser ⌘6",
        "Checklist ⌘7",
      ]);
      // The view you're in is the one checked.
      expect(items.map((i) => i.getAttribute("aria-checked"))).toEqual([
        "true",
        "false",
        "false",
        "false",
        "false",
        "false",
        "false",
      ]);
    });

    it("switches the view, closes, and remembers the choice", async () => {
      const user = userEvent.setup();
      render(FloatingChat);
      await user.click(await screen.findByRole("button", { name: "View" }));
      await user.click(screen.getByRole("menuitemradio", { name: /Calendar/ }));
      expect(screen.queryByRole("menu")).toBeNull();
      expect(localStorage.getItem("floating-chat-mode")).toBe("calendar");
      await user.click(screen.getByRole("button", { name: "View" }));
      expect(
        screen.getByRole("menuitemradio", { name: /Calendar/ }).getAttribute("aria-checked"),
      ).toBe("true");
    });

    it("closes on Escape without closing the window, and on a click elsewhere", async () => {
      const user = userEvent.setup();
      render(FloatingChat);
      await user.click(await screen.findByRole("button", { name: "View" }));
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("menu")).toBeNull();
      expect(hidden).toBe(0);
      await user.click(screen.getByRole("button", { name: "View" }));
      await user.click(document.body);
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("still switches with ⌘1 to ⌘7", async () => {
      const user = userEvent.setup();
      render(FloatingChat);
      await screen.findByRole("button", { name: "View" });
      await user.keyboard("{Meta>}3{/Meta}");
      expect(localStorage.getItem("floating-chat-mode")).toBe("tasks");
      await user.keyboard("{Meta>}5{/Meta}");
      expect(localStorage.getItem("floating-chat-mode")).toBe("canvas");
      expect(await screen.findByRole("application", { name: /Canvas/ })).toBeTruthy();
      await user.keyboard("{Meta>}6{/Meta}");
      expect(localStorage.getItem("floating-chat-mode")).toBe("browser");
      expect(await screen.findByRole("textbox", { name: "Address" })).toBeTruthy();
      // Ctrl is what Linux has in place of ⌘.
      await user.keyboard("{Control>}7{/Control}");
      expect(localStorage.getItem("floating-chat-mode")).toBe("checklist");
      expect(await screen.findByText(/Connect Task App in Settings/)).toBeTruthy();
    });
  });

  it("has no button that moves the window back to the corner", async () => {
    render(FloatingChat);
    await screen.findByRole("button", { name: "View" });
    expect(screen.queryByRole("button", { name: "Reset position" })).toBeNull();
  });

  it("shows its buttons when the app says the pointer is over an inactive window", async () => {
    render(FloatingChat);
    const panel = document.querySelector(".panel")!;
    await screen.findByRole("button", { name: "New chat" });
    expect(panel.classList.contains("over")).toBe(false);
    await emit("quick-pointer", true);
    await waitFor(() => expect(panel.classList.contains("over")).toBe(true));
    await emit("quick-pointer", false);
    await waitFor(() => expect(panel.classList.contains("over")).toBe(false));
  });

  it("looks plainer when it isn't the active window, and is told when it is", async () => {
    render(FloatingChat);
    const panel = document.querySelector(".panel")!;
    await screen.findByRole("button", { name: "New chat" });
    window.dispatchEvent(new Event("blur"));
    await waitFor(() => expect(panel.classList.contains("focused")).toBe(false));
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(panel.classList.contains("focused")).toBe(true));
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
    await view(user, "Notes");
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(note.getAttribute("contenteditable")).toBe("true"));
    typeInto(note, "buy milk");
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Floating note.md")).toBe("buy milk"));
    expect(screen.getByText("8 characters")).toBeTruthy();
    expect(localStorage.getItem("floating-chat-mode")).toBe("notes");
    // The chat's own buttons give way to the note's.
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    // Notes aren't chats, so they stay out of the chat list.
    await view(user, "Chat");
    await user.click(await screen.findByRole("button", { name: "Choose a chat" }));
    const list = await screen.findByRole("listbox", { name: "Chats" });
    await waitFor(() => expect(list.textContent).toContain("Trip planning"));
    expect(list.textContent).not.toContain("Notepad");
  });

  it("opens a slash menu in the note: arrows and Enter pick a command, and Esc closes only the menu", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await view(user, "Notes");
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(note.getAttribute("contenteditable")).toBe("true"));
    const editor = editorOf(note);
    editor.focus();
    typeInto(note, "/");
    editor.dispatch({ selection: { anchor: editor.state.doc.length } });
    expect(await screen.findByRole("listbox", { name: "Insert" })).toBeTruthy();
    // Esc closes the menu and leaves the window alone.
    fireEvent.keyDown(note, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Insert" })).toBeNull());
    expect(hidden).toBe(0);
    // A new slash opens it again; Down then Enter picks the second heading.
    replaceNote(note, "");
    typeInto(note, "/h");
    editor.dispatch({ selection: { anchor: editor.state.doc.length } });
    await screen.findByRole("listbox", { name: "Insert" });
    fireEvent.keyDown(note, { key: "ArrowDown" });
    fireEvent.keyDown(note, { key: "Enter" });
    await waitFor(() => expect(noteText(note)).toBe("## "));
    expect(screen.queryByRole("listbox", { name: "Insert" })).toBeNull();
  });

  it("tells the app when the note has the keyboard, and types the talk key's words at the cursor", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await view(user, "Notes");
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(note.getAttribute("contenteditable")).toBe("true"));
    typeInto(note, "buy milk");
    const editor = editorOf(note);
    editor.dispatch({ selection: { anchor: editor.state.doc.length } });
    editor.focus();
    await waitFor(() => expect(noteFocus.at(-1)).toBe(true));
    // Words that arrive without the talk key having started in this note are ignored.
    await emit("voice-main-transcript", { text: "stray" });
    await new Promise((r) => setTimeout(r, 20));
    expect(noteText(note)).toBe("buy milk");
    await emit("voice-main-key");
    expect(await screen.findByRole("status", { name: "Listening" })).toBeTruthy();
    await emit("voice-partial", { text: "and eggs" });
    expect(await screen.findByRole("status", { name: "and eggs" })).toBeTruthy();
    await emit("voice-state", { state: "transcribing" });
    expect(await screen.findByRole("status", { name: "Transcribing" })).toBeTruthy();
    await emit("voice-main-transcript", { text: " and eggs " });
    await emit("voice-state", { state: "idle" });
    await waitFor(() => expect(noteText(note)).toBe("buy milk and eggs"));
    await waitFor(() => expect(screen.queryByRole("status", { name: "Transcribing" })).toBeNull());
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Floating note.md")).toBe("buy milk and eggs"),
    );
  });

  it("tells the app when the note is on screen, and saves it before the app restarts", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await view(user, "Notes");
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(note.getAttribute("contenteditable")).toBe("true"));
    await waitFor(() => expect(noteOpen.at(-1)).toBe(true));
    typeInto(note, "unsaved");
    // Before the save delay has passed.
    await emit("app-will-restart");
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Floating note.md")).toBe("unsaved"));
    await view(user, "Chat");
    await waitFor(() => expect(noteOpen.at(-1)).toBe(false));
  });

  it("offers to create a note in each approved vault when the search finds none, and opens it", async () => {
    const user = userEvent.setup();
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: true,
        rootId: "obsidian:v1",
        newNoteFolder: "Inbox",
      },
      {
        id: "v3",
        name: "Home",
        path: "/v/home",
        approved: true,
        rootId: "obsidian:v3",
        newNoteFolder: "",
      },
      {
        id: "v2",
        name: "Old",
        path: "/v/old",
        approved: false,
        rootId: "obsidian:v2",
        newNoteFolder: "",
      },
    ];
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Choose a note" }));
    const list = await screen.findByRole("listbox", { name: "Notes" });
    // Nothing to create until you type a name.
    expect(screen.queryByRole("button", { name: /Create/ })).toBeNull();
    await user.type(screen.getByRole("searchbox", { name: "Search notes" }), "Context library");
    const inWork = await screen.findByRole("option", {
      name: /Create “Context library”\s*Work · Inbox/,
    });
    expect(list.textContent).toContain("Home");
    expect(list.textContent).not.toContain("Old");
    await user.click(inWork);
    expect(created).toEqual([{ vault: "v1", name: "Context library" }]);
    await waitFor(() =>
      expect(localStorage.getItem("floating-note-target")).toContain("Inbox/Context library.md"),
    );
    expect(await screen.findByRole("textbox", { name: "Note" })).toBeTruthy();
  });

  it("opens the action panel with ⌘K, filters it, and runs an action with Enter", async () => {
    const user = userEvent.setup();
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: true,
        rootId: "obsidian:v1",
        newNoteFolder: "",
      },
    ];
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    await screen.findByRole("button", { name: "Choose a note" });
    await user.keyboard("{Meta>}k{/Meta}");
    const search = await screen.findByRole("textbox", { name: "Search for actions" });
    expect(document.activeElement).toBe(search);
    // The actions of the open view, and a way to each of the other views.
    expect(screen.getByRole("option", { name: /New note/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Go to Chat/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Go to Notes/ })).toBeNull();
    await user.type(search, "tasks");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("group", { name: "Actions" })).toBeNull();
    expect(localStorage.getItem("floating-chat-mode")).toBe("tasks");
  });

  it("closes the action panel with Escape before the window, and arrows move the highlight", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Actions" }));
    const search = await screen.findByRole("textbox", { name: "Search for actions" });
    const first = screen.getAllByRole("option")[0];
    expect(first?.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("option")[1]?.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(screen.getAllByRole("option").at(-1)?.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Actions" })).toBeNull();
    expect(search.isConnected).toBe(false);
    expect(hidden).toBe(0);
  });

  it("the action panel lists matching apps and Enter opens the first, then hides the window", async () => {
    const user = userEvent.setup();
    apps = [
      { name: "Safari", path: "/Applications/Safari.app" },
      { name: "Slack", path: "/Applications/Slack.app" },
    ];
    render(FloatingChat);
    await user.keyboard("{Meta>}k{/Meta}");
    const search = await screen.findByRole("textbox", { name: "Search for actions" });
    // Nothing is searched until something is typed.
    expect(appQueries).toEqual([]);
    expect(screen.queryByText("Applications")).toBeNull();
    await user.type(search, "saf");
    expect(await screen.findByRole("option", { name: /Safari/ })).toBeTruthy();
    expect(screen.getByText("Applications")).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Slack/ })).toBeNull();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(launched).toEqual(["/Applications/Safari.app"]));
    await waitFor(() => expect(hidden).toBe(1));
    expect(screen.queryByRole("group", { name: "Actions" })).toBeNull();
  });

  it("shows matching actions before apps, and drops an app list for a query that has changed", async () => {
    const user = userEvent.setup();
    apps = [{ name: "Notes", path: "/System/Applications/Notes.app" }];
    render(FloatingChat);
    await user.keyboard("{Meta>}k{/Meta}");
    const search = await screen.findByRole("textbox", { name: "Search for actions" });
    await user.type(search, "go to");
    // Actions only: no app has that name.
    await waitFor(() => expect(appQueries.at(-1)).toBe("go to"));
    expect(screen.queryByText("Applications")).toBeNull();
    await user.clear(search);
    await user.type(search, "notes");
    const rows = await screen.findAllByRole("option");
    expect(rows.at(-1)?.textContent).toContain("Notes");
    // Clearing the box clears the apps too.
    await user.clear(search);
    await waitFor(() => expect(screen.queryByText("Applications")).toBeNull());
  });

  it("Enter in the action panel waits for the apps for what is typed", async () => {
    const user = userEvent.setup();
    // No action's name matches these, so the first row is always an app.
    apps = [
      { name: "Slack", path: "/Applications/Slack.app" },
      { name: "Slate", path: "/Applications/Slate.app" },
    ];
    holdAppsFor = "slate";
    render(FloatingChat);
    await user.keyboard("{Meta>}k{/Meta}");
    const search = await screen.findByRole("textbox", { name: "Search for actions" });
    await user.type(search, "sla");
    expect(await screen.findByRole("option", { name: /Slack/ })).toBeTruthy();
    // The answer for "slate" is still on its way; Enter must not open Slack from the old list.
    await user.type(search, "te{Enter}");
    await waitFor(() => expect(appQueries.at(-1)).toBe("slate"));
    expect(launched).toEqual([]);
    releaseApps();
    await waitFor(() => expect(launched).toEqual(["/Applications/Slate.app"]));
  });

  it("says so when an app can't be opened and keeps the window", async () => {
    const user = userEvent.setup();
    apps = [{ name: "Safari", path: "/Applications/Safari.app" }];
    failLaunch = true;
    render(FloatingChat);
    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(await screen.findByRole("textbox", { name: "Search for actions" }), "saf");
    await user.click(await screen.findByRole("option", { name: /Safari/ }));
    expect(await screen.findByText(/Couldn't open the app/)).toBeTruthy();
    expect(hidden).toBe(0);
  });

  it("the New note action opens the note list ready to type a name", async () => {
    const user = userEvent.setup();
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: true,
        rootId: "obsidian:v1",
        newNoteFolder: "",
      },
    ];
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    await screen.findByRole("button", { name: "Choose a note" });
    await user.keyboard("{Meta>}k{/Meta}");
    await user.click(await screen.findByRole("option", { name: /New note/ }));
    const box = await screen.findByRole("searchbox", { name: "Search notes" });
    await waitFor(() => expect(document.activeElement).toBe(box));
  });

  it("offers Create task in task app from any view, without switching views", async () => {
    const user = userEvent.setup();
    taskTools = [{ connection: "Task App", tool: "create_issue", granted: true, available: true }];
    render(FloatingChat);
    await screen.findByRole("button", { name: "New chat" });
    await user.keyboard("{Meta>}k{/Meta}");
    await user.click(await screen.findByRole("option", { name: /Create task in task app/ }));
    expect(await screen.findByRole("dialog", { name: "Create task" })).toBeTruthy();
    // Still on the chat view.
    expect(screen.getByRole("button", { name: "New chat" })).toBeTruthy();
  });

  it("does not offer Create task when no task app can make issues", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await screen.findByRole("button", { name: "New chat" });
    await user.keyboard("{Meta>}k{/Meta}");
    await screen.findByRole("option", { name: /Go to Notes/ });
    expect(screen.queryByRole("option", { name: /Create task/ })).toBeNull();
  });

  it("has a + button that makes a new chat, note, task or event for the open view", async () => {
    const user = userEvent.setup();
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: true,
        rootId: "obsidian:v1",
        newNoteFolder: "",
      },
    ];
    render(FloatingChat);
    expect(await screen.findByRole("button", { name: "New chat" })).toBeTruthy();
    await view(user, "Notes");
    await user.click(await screen.findByRole("button", { name: "New note" }));
    const box = await screen.findByRole("searchbox", { name: "Search notes" });
    await waitFor(() => expect(document.activeElement).toBe(box));
    await view(user, "Tasks");
    await user.click(await screen.findByRole("button", { name: "New task" }));
    const add = await screen.findByRole("textbox", { name: "Add a task" });
    await waitFor(() => expect(document.activeElement).toBe(add));
    await view(user, "Calendar");
    // No calendar is connected here, so it says where events can be added instead.
    await user.click(await screen.findByRole("button", { name: "New event" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Google Calendar");
  });

  it("shows one of the note list, the action panel and the view menu at a time", async () => {
    const user = userEvent.setup();
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: true,
        rootId: "obsidian:v1",
        newNoteFolder: "",
      },
    ];
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "New note" }));
    await screen.findByRole("searchbox", { name: "Search notes" });
    // The panel replaces the list ...
    await user.keyboard("{Meta>}k{/Meta}");
    await screen.findByRole("group", { name: "Actions" });
    expect(screen.queryByRole("searchbox", { name: "Search notes" })).toBeNull();
    // ... and the view menu replaces the panel.
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "New note" }));
    await screen.findByRole("searchbox", { name: "Search notes" });
    await user.click(screen.getByRole("button", { name: "View" }));
    await screen.findByRole("menu", { name: "View" });
    expect(screen.queryByRole("searchbox", { name: "Search notes" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await screen.findByRole("group", { name: "Actions" });
    expect(screen.queryByRole("menu", { name: "View" })).toBeNull();
  });

  it("closes the note list and the view menu when you click outside them", async () => {
    const user = userEvent.setup();
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: true,
        rootId: "obsidian:v1",
        newNoteFolder: "",
      },
    ];
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    const note = await screen.findByRole("textbox", { name: "Note" });
    await user.click(await screen.findByRole("button", { name: "Choose a note" }));
    await screen.findByRole("searchbox", { name: "Search notes" });
    // Clicks inside the list keep it open.
    await user.click(screen.getByRole("searchbox", { name: "Search notes" }));
    expect(screen.queryByRole("searchbox", { name: "Search notes" })).not.toBeNull();
    await user.click(note);
    expect(screen.queryByRole("searchbox", { name: "Search notes" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "View" }));
    await screen.findByRole("menu", { name: "View" });
    await user.click(note);
    expect(screen.queryByRole("menu", { name: "View" })).toBeNull();
    // The action panel's backdrop closes it the same way.
    await user.keyboard("{Meta>}k{/Meta}");
    await screen.findByRole("group", { name: "Actions" });
    // It covers the window, so a click lands on it (jsdom has no hit testing to do that for us).
    await user.click(document.querySelector(".backdrop") as Element);
    expect(screen.queryByRole("group", { name: "Actions" })).toBeNull();
  });

  it("doesn't repeat a + click when you switch back to Tasks or Calendar", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await view(user, "Calendar");
    await user.click(await screen.findByRole("button", { name: "New event" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Google Calendar");
    await view(user, "Chat");
    await view(user, "Calendar");
    // A new Calendar view starts clean: the old request isn't made again.
    await screen.findByRole("button", { name: "New event" });
    expect(screen.queryByRole("alert")).toBeNull();
    await view(user, "Tasks");
    await user.click(await screen.findByRole("button", { name: "New task" }));
    const add = await screen.findByRole("textbox", { name: "Add a task" });
    await waitFor(() => expect(document.activeElement).toBe(add));
    await view(user, "Chat");
    await view(user, "Tasks");
    await screen.findByText(/Your checklist is empty/);
    // The old request isn't made again, so no new line is open.
    expect(screen.queryByRole("textbox", { name: "Add a task" })).toBeNull();
  });

  it("creates a note once however many times Enter is pressed", async () => {
    const user = userEvent.setup();
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: true,
        rootId: "obsidian:v1",
        newNoteFolder: "Inbox",
      },
    ];
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "New note" }));
    const box = await screen.findByRole("searchbox", { name: "Search notes" });
    await user.type(box, "Once");
    await user.keyboard("{Enter}{Enter}{Enter}");
    await waitFor(() =>
      expect(localStorage.getItem("floating-note-target")).toContain("Inbox/Once.md"),
    );
    expect(created).toHaveLength(1);
  });

  it("keeps the error banner out from under the chat list", async () => {
    const user = userEvent.setup();
    failOpen = true;
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Open in app" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Choose a chat" }));
    await screen.findByRole("listbox", { name: "Chats" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("walks the note list with the arrow keys and opens the highlighted row with Enter", async () => {
    const user = userEvent.setup();
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: true,
        rootId: "obsidian:v1",
        newNoteFolder: "",
      },
    ];
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Choose a note" }));
    await screen.findByRole("option", { name: /Rocket/ });
    const search = screen.getByRole("searchbox", { name: "Search notes" });
    // The cursor stays in the search box; the highlight moves.
    expect(document.activeElement).toBe(search);
    const selected = () =>
      screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true");
    expect(selected()?.textContent).toContain("Notepad");
    await user.keyboard("{ArrowDown}");
    expect(selected()?.textContent).toContain("Rocket");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    // Up from the first row wraps to the last.
    expect(selected()?.textContent).toContain("Todo");
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await waitFor(() =>
      expect(localStorage.getItem("floating-note-target")).toContain("Ideas/Rocket.md"),
    );
  });

  it("opens and edits a note from an approved Obsidian vault, and goes back to the notepad", async () => {
    const user = userEvent.setup();
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: true,
        rootId: "obsidian:v1",
        newNoteFolder: "Inbox",
      },
      {
        id: "v2",
        name: "Old",
        path: "/v/old",
        approved: false,
        rootId: "obsidian:v2",
        newNoteFolder: "",
      },
    ];
    fs.files.set("obsidian:v1/Ideas/Rocket.md", "# Rocket\n\nlaunch");
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    await user.click(await screen.findByRole("button", { name: "Choose a note" }));
    const list = await screen.findByRole("listbox", { name: "Notes" });
    // Only approved vaults' notes are offered, and the floating note stays first.
    await waitFor(() => expect(list.textContent).toContain("Rocket"));
    expect(list.textContent).toContain("Notepad");
    expect(list.textContent).not.toContain("Old");
    await user.click(screen.getByRole("option", { name: /Rocket/ }));
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(noteText(note)).toBe("# Rocket\n\nlaunch"));
    await waitFor(() => expect(note.getAttribute("contenteditable")).toBe("true"));
    typeInto(note, " now");
    await waitFor(() =>
      expect(fs.files.get("obsidian:v1/Ideas/Rocket.md")).toBe("# Rocket\n\nlaunch now"),
    );
    // The floating note was not touched, and the choice is remembered.
    expect(fs.files.has("lib-1/Notes/Floating note.md")).toBe(false);
    expect(localStorage.getItem("floating-note-target")).toContain("Ideas/Rocket.md");
    await user.click(screen.getByRole("button", { name: "Choose a note" }));
    await user.click(await screen.findByRole("option", { name: /Notepad/ }));
    await waitFor(() => expect(localStorage.getItem("floating-note-target")).toBeNull());
  });

  it("has no title when no vault is approved", async () => {
    localStorage.setItem("floating-chat-mode", "notes");
    render(FloatingChat);
    await screen.findByRole("textbox", { name: "Note" });
    expect(screen.queryByRole("button", { name: "Choose a note" })).toBeNull();
    expect(screen.queryByText("Notes")).toBeNull();
  });

  it("opens in the mode you left it and shows the note you wrote before", async () => {
    localStorage.setItem("floating-chat-mode", "notes");
    fs.files.set("lib-1/Notes/Floating note.md", "from last time");
    render(FloatingChat);
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(noteText(note)).toBe("from last time"));
  });

  it("keeps your edits below a newer copy when the note changed elsewhere", async () => {
    localStorage.setItem("floating-chat-mode", "notes");
    fs.files.set("lib-1/Notes/Floating note.md", "one");
    render(FloatingChat);
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(noteText(note)).toBe("one"));
    fs.beforeNextWrite(() => fs.files.set("lib-1/Notes/Floating note.md", "one, from Obsidian"));
    typeInto(note, " two");
    await waitFor(() => expect(noteText(note)).toBe("one, from Obsidian\n\n---\n\none two"));
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Floating note.md")).toBe(
        "one, from Obsidian\n\n---\n\none two",
      ),
    );
  });

  it("keeps text typed while a save was running when the note changed elsewhere", async () => {
    localStorage.setItem("floating-chat-mode", "notes");
    fs.files.set("lib-1/Notes/Floating note.md", "one");
    render(FloatingChat);
    const note = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(noteText(note)).toBe("one"));
    fs.beforeNextWrite(() => {
      fs.files.set("lib-1/Notes/Floating note.md", "one, from Obsidian");
      // More typing lands while the write is in flight.
      replaceNote(note, "one two three");
    });
    typeInto(note, " two");
    await waitFor(() => expect(noteText(note)).toBe("one, from Obsidian\n\n---\n\none two three"));
  });

  it("leaves a note it can't read alone instead of writing a second copy", async () => {
    localStorage.setItem("floating-chat-mode", "notes");
    fs.files.set("lib-1/Notes/Floating note.md", "precious");
    readError = (path) => (path === "Notes/Floating note.md" ? "Permission denied" : undefined);
    render(FloatingChat);
    const alert = await screen.findByText(/Couldn't open the note/);
    expect(alert.textContent).toContain("Permission denied");
    const note = screen.getByRole("textbox", { name: "Note" });
    expect(note.getAttribute("contenteditable")).toBe("false");
    await new Promise((r) => setTimeout(r, 600));
    expect([...fs.files.keys()].filter((k) => k.includes("Floating note"))).toEqual([
      "lib-1/Notes/Floating note.md",
    ]);
  });

  it("switches to tasks and calendar with the buttons or ⌘3 and ⌘4, and remembers the mode", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    await view(user, "Tasks");
    expect(screen.getByRole("button", { name: "View" }).title).toBe("View: Tasks");
    expect(localStorage.getItem("floating-chat-mode")).toBe("tasks");
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    await user.keyboard("{Meta>}4{/Meta}");
    expect(screen.getByRole("button", { name: "View" }).title).toBe("View: Calendar");
    expect(localStorage.getItem("floating-chat-mode")).toBe("calendar");
    await user.keyboard("{Meta>}1{/Meta}");
    expect(screen.getByRole("button", { name: "Choose a chat" })).toBeTruthy();
  });

  describe("highlighted text in a note", () => {
    /** Highlights the first `length` characters of the note, with the editor in the keyboard. */
    const highlight = (note: HTMLElement, length: number) => {
      const view = editorOf(note);
      // jsdom has no layout: say where the words are.
      const at = { left: 40, right: 120, top: 100, bottom: 118 };
      vi.spyOn(view, "coordsAtPos").mockReturnValue(at);
      vi.spyOn(view, "hasFocus", "get").mockReturnValue(true);
      view.dispatch({ selection: { anchor: 0, head: length } });
    };

    it("offers Add to checklist and Ask in side chat", async () => {
      const user = userEvent.setup();
      render(FloatingChat);
      await view(user, "Notes");
      const note = await screen.findByRole("textbox", { name: "Note" });
      await waitFor(() => expect(note.getAttribute("contenteditable")).toBe("true"));
      typeInto(note, "buy milk");
      expect(screen.queryByRole("toolbar", { name: "Highlighted text" })).toBeNull();
      highlight(note, 8);
      const bar = await screen.findByRole("toolbar", { name: "Highlighted text" });
      expect(bar.textContent).toContain("Add to checklist");
      expect(bar.textContent).toContain("Ask in side chat");
    });

    it("adds each highlighted line to the checklist", async () => {
      const user = userEvent.setup();
      render(FloatingChat);
      await view(user, "Notes");
      const note = await screen.findByRole("textbox", { name: "Note" });
      await waitFor(() => expect(note.getAttribute("contenteditable")).toBe("true"));
      typeInto(note, "- buy milk\n- call Sam");
      highlight(note, 21);
      await user.click(await screen.findByRole("button", { name: "Add to checklist" }));
      await waitFor(() =>
        expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] buy milk\n- [ ] call Sam\n"),
      );
      expect(await screen.findByText("Added 2 to your checklist")).toBeTruthy();
    });

    it("opens the side chat with the words quoted in the message box", async () => {
      const user = userEvent.setup();
      render(FloatingChat);
      await view(user, "Notes");
      const note = await screen.findByRole("textbox", { name: "Note" });
      await waitFor(() => expect(note.getAttribute("contenteditable")).toBe("true"));
      typeInto(note, "buy milk");
      highlight(note, 8);
      await user.click(await screen.findByRole("button", { name: "Ask in side chat" }));
      const dialog = await screen.findByRole("dialog", { name: "Side chat about your note" });
      const box = within(dialog).getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
      await waitFor(() => expect(box.value).toBe("> buy milk"));
    });
  });

  it("keeps a side chat button in the notes and tasks views only", async () => {
    const user = userEvent.setup();
    render(FloatingChat);
    expect(screen.queryByRole("button", { name: /Ask about your/ })).toBeNull();
    await view(user, "Notes");
    expect(await screen.findByRole("button", { name: "Ask about your note" })).toBeTruthy();
    await view(user, "Tasks");
    expect(await screen.findByRole("button", { name: "Ask about your tasks" })).toBeTruthy();
    await view(user, "Calendar");
    expect(screen.queryByRole("button", { name: /Ask about your/ })).toBeNull();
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

  // jsdom doesn't load a component's scoped CSS, so the rule that dims the title is read from the
  // source: it must not depend on the window being inactive, and the keyboard must keep it full.
  describe("the title is faint whenever the pointer is outside", () => {
    const rule = () => {
      const css = readFileSync("apps/desktop/src/components/FloatingChat.svelte", "utf8");
      const found = css.match(/(\.panel:not\(\.over\)[^{]*\.chooser \.name) \{/);
      return found?.[1] ?? "";
    };

    it("whether or not the window is active", () => {
      expect(rule()).toContain(":not(.over):not(:hover)");
      expect(rule()).not.toContain(".focused");
    });

    it("unless a key put focus on one of the buttons", () => {
      expect(rule()).toContain(":not(:has(.bar :focus-visible))");
    });
  });
});
