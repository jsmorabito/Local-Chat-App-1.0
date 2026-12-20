<script lang="ts">
  import TaskDialog from "./TaskDialog.svelte";
  import { sourcesOf } from "../lib/connectorData";
  import { writers } from "../lib/taskList";
  import { toast } from "../lib/toast.svelte";
  import MenuList, { type MenuItem } from "./ui/MenuList.svelte";
  import { onMount } from "svelte";
  import { createScope } from "../lib/scope";
  import ActionPanel, { type PanelAction } from "./ActionPanel.svelte";
  import ChatView from "./ChatView.svelte";
  import ChatPicker from "./ChatPicker.svelte";
  import NotePicker from "./NotePicker.svelte";
  import NotesPad from "./NotesPad.svelte";
  import TasksPad, { type TaskChoice } from "./TasksPad.svelte";
  import SideChat from "./SideChat.svelte";
  import { sideContext } from "../lib/sideChat";
  import CalendarPad from "./CalendarPad.svelte";
  import BrowserPad, { type BrowserCommand } from "./BrowserPad.svelte";
  import CanvasPad, { type CanvasCommand } from "./CanvasPad.svelte";
  import {
    floatBrowserHide,
    listChats,
    onChatFileChanged,
    onFloatingOpenChat,
    onQuickClose,
    onFloatingOpenMode,
    obsidianCreateNote,
    obsidianNotes,
    obsidianVaults,
    onQuickPointer,
    openApp,
    openInMainWindow,
    quickHide,
    searchApps,
    type Vault,
  } from "../lib/backend";
  import { isArchived } from "../lib/chatActions";
  import { sidebarItems, type SidebarItem } from "../lib/chatList";

  /** The chat being shown ("<library id>/<path>"); none means a new chat. */
  let chatKey = $state<string | undefined>(undefined);
  /** Remounts the chat view when another chat is opened. */
  let generation = $state(0);
  /** Every chat, so the open one still has its title if it was archived since. */
  let all = $state<SidebarItem[]>([]);
  /** The chats to choose from: archived ones stay out, as in the sidebar. */
  const items = $derived(all.filter((i) => !isArchived(i)));
  let listOpen = $state(false);
  /** Where the mode choice is kept between launches. */
  const MODE_KEY = "floating-chat-mode";
  type Mode = "chat" | "notes" | "tasks" | "calendar" | "canvas" | "browser";
  const MODES: Mode[] = ["chat", "notes", "tasks", "calendar", "canvas", "browser"];
  const LABELS: Record<Mode, string> = {
    chat: "Chat",
    notes: "Notes",
    tasks: "Tasks",
    calendar: "Calendar",
    canvas: "Canvas",
    browser: "Browser",
  };
  /** Chat, a note, your tasks, your calendar, the canvas or a web page; the window opens in whichever you left it. */
  let mode = $state<Mode>(readMode());

  function readMode(): Mode {
    try {
      const saved = localStorage.getItem(MODE_KEY);
      return MODES.find((m) => m === saved) ?? "chat";
    } catch {
      return "chat";
    }
  }

  /** A note in an Obsidian vault you approved in Settings. */
  interface NoteRef {
    rootId: string;
    path: string;
    vault: string;
  }
  const NOTE_KEY = "floating-note-target";
  /** The vault note being edited, or null for the floating note. */
  let noteTarget = $state<NoteRef | null>(readNote());
  let vaultNotes = $state<NoteRef[]>([]);
  /** Whether any vault is approved; without one the note header stays a plain heading. */
  let hasVaults = $state(false);
  /** The approved vaults, where a note you searched for but didn't find can be created. */
  let approvedVaults = $state<Vault[]>([]);
  /** Why creating a note failed, shown in the note list. */
  let createError = $state<string | null>(null);

  function readNote(): NoteRef | null {
    try {
      const saved = JSON.parse(localStorage.getItem(NOTE_KEY) ?? "null") as Partial<NoteRef> | null;
      return saved && typeof saved.rootId === "string" && typeof saved.path === "string"
        ? { rootId: saved.rootId, path: saved.path, vault: String(saved.vault ?? "") }
        : null;
    } catch {
      return null;
    }
  }

  function noteName(path: string): string {
    return (path.split("/").pop() ?? path).replace(/\.md$/i, "");
  }

  function chooseNote(next: NoteRef | null) {
    noteTarget = next;
    listOpen = false;
    try {
      if (next) localStorage.setItem(NOTE_KEY, JSON.stringify(next));
      else localStorage.removeItem(NOTE_KEY);
    } catch {
      // No storage: the choice lasts until the app quits.
    }
  }

  /** The notes of every approved vault; also drops a choice whose vault is no longer approved. */
  async function loadVaultNotes() {
    const approved = (await obsidianVaults()).filter((v) => v.approved);
    hasVaults = approved.length > 0;
    approvedVaults = approved;
    const lists = await Promise.all(
      approved.map(async (v) =>
        (await obsidianNotes(v.id)).map((path) => ({ rootId: v.rootId, path, vault: v.name })),
      ),
    );
    vaultNotes = lists.flat();
    if (noteTarget && !approved.some((v) => v.rootId === noteTarget?.rootId)) chooseNote(null);
  }

  /** The note and task views, which the side chat reads its context from. */
  let notesPad = $state<NotesPad | undefined>(undefined);
  let tasksPad = $state<TasksPad | undefined>(undefined);
  let sideChat = $state<SideChat | undefined>(undefined);
  /** The notes and tasks views have a side chat, with the view's content as context. */
  const hasSide = $derived(mode === "notes" || mode === "tasks");
  const sideLabel = $derived(mode === "tasks" ? "tasks" : "note");
  function sideText(): string {
    return mode === "notes"
      ? sideContext(`note "${noteTitle}"`, notesPad?.content() ?? "", {
          selection: notesPad?.selected(),
          edits: true,
        })
      : mode === "tasks"
        ? sideContext("tasks", tasksPad?.content() ?? "")
        : "";
  }

  /** Counts "new task" and "new event" requests, which the task and calendar views act on. */
  let addTaskRequest = $state(0);
  /** What the Tasks view's switcher offers (it reports this) and which one you chose. */
  let taskChoices = $state<TaskChoice[]>([]);
  let taskView = $state("");
  /** The one in force, which is not the one you chose if that app has gone. */
  let taskCurrent = $state("");
  let taskMenu = $state(false);
  let addEventRequest = $state(0);
  /** The canvas view's latest request: a new card, add images, fit the view, clear it. */
  let canvasCommand = $state<CanvasCommand>({ name: "fit", n: 0 });
  const askCanvas = (name: CanvasCommand["name"]) =>
    (canvasCommand = { name, n: canvasCommand.n + 1 });
  /** The browser view's latest request: focus the address bar, reload the page. */
  /** Whether the page in the browser view is pale or deep; the header takes the same tone. */
  let browserTone = $state<"light" | "dark" | null>(null);
  let browserCommand = $state<BrowserCommand>({ name: "focus", n: 0 });
  const askBrowser = (name: BrowserCommand["name"]) =>
    (browserCommand = { name, n: browserCommand.n + 1 });

  /** What the + button makes in the open view. */
  const ADD: Record<Mode, { label: string; key?: string }> = {
    chat: { label: "New chat", key: "⌘N" },
    notes: { label: "New note", key: "⌘N" },
    tasks: { label: "New task" },
    calendar: { label: "New event" },
    canvas: { label: "New note card" },
    browser: { label: "Go to address" },
  };

  /** The + button: a new chat, note, task or event, whichever view is open. */
  function addNew() {
    closeOverlays();
    if (mode === "chat") open(undefined);
    else if (mode === "notes") newNote();
    else if (mode === "tasks") addTaskRequest++;
    else if (mode === "calendar") addEventRequest++;
    else if (mode === "browser") askBrowser("focus");
    else askCanvas("text");
  }

  /** The "Create task" dialog is open: a new issue in a task app, whichever view is showing. */
  let taskDialog = $state(false);
  /** A connected task app can make issues; the action is only offered when one can. */
  let canCreateTask = $state(false);
  async function checkTaskApps() {
    try {
      canCreateTask = writers(await sourcesOf()).length > 0;
    } catch {
      canCreateTask = false;
    }
  }

  function toggleActions() {
    const opening = !actionsOpen;
    // Connections change while the window is open, so look again each time the panel opens.
    if (opening) void checkTaskApps();
    closeOverlays();
    actionsOpen = opening;
  }

  /** The ⌘K action panel is open. */
  let actionsOpen = $state(false);

  /** Opens the note list ready to type a name: a name nothing matches can be created. */
  function newNote() {
    setMode("notes");
    closeOverlays();
    listOpen = true;
    createError = null;
    void loadVaultNotes();
  }

  function browse() {
    closeOverlays();
    listOpen = true;
    void (mode === "notes" ? loadVaultNotes() : refresh());
  }

  const ICONS = {
    plus: "M8 3v10M3 8h10",
    list: "M3 4.5h10M3 8h10M3 11.5h10",
    out: "M5.5 3H13v7.5M13 3 3.5 12.5",
    chat: "M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z",
    notes: "M4 2h6l3 3v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM6 8h4M6 11h4",
    tasks: "M3 4.5l1.2 1.2L6.5 3.4M3 10.5l1.2 1.2 2.3-2.3M9 5h4M9 11h4",
    app: "M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM6 6h4v4H6z",
    calendar:
      "M3.5 3.5h9a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM2.5 7h11M5.5 2v3M10.5 2v3",
    // Lucide's "layout-freeform", scaled from 24 to 16.
    canvas:
      "M2.67 2h3.33a.67.67 0 0 1 .67.67V6a.67.67 0 0 1-.67.67H2.67A.67.67 0 0 1 2 6V2.67A.67.67 0 0 1 2.67 2zM10 2.67h3.33a.67.67 0 0 1 .67.67v3.33a.67.67 0 0 1-.67.67H10a.67.67 0 0 1-.67-.67V3.33a.67.67 0 0 1 .67-.66zM3.33 9.33h3.33a.67.67 0 0 1 .67.67v3.33a.67.67 0 0 1-.67.67H3.33a.67.67 0 0 1-.67-.67V10a.67.67 0 0 1 .67-.67z",
    image: "M2.5 3.5h11v9h-11zM2.5 11l3.5-3.5 3 3 2-2 2.5 2.5M10.5 6.5h.01",
    fit: "M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10",
    clear: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5",
    browser:
      "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM2.5 8h11M8 2.5c1.7 1.6 2.5 3.4 2.5 5.5S9.7 11.9 8 13.5C6.3 11.9 5.5 10.1 5.5 8S6.3 4.1 8 2.5z",
    reload: "M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3",
  } as const;

  /** What the panel offers: the actions of the open view, then a way to each of the other views. */
  const panelActions = $derived.by((): PanelAction[] => {
    const own: PanelAction[] =
      mode === "chat"
        ? [
            {
              id: "new-chat",
              label: "New chat",
              icon: ICONS.plus,
              shortcut: "⌘N",
              run: () => open(undefined),
            },
            {
              id: "browse-chats",
              label: "Browse chats",
              icon: ICONS.list,
              shortcut: "⌘P",
              run: browse,
            },
            {
              id: "open-in-app",
              label: "Open in app",
              icon: ICONS.out,
              run: () => void openInApp(),
            },
          ]
        : mode === "notes"
          ? [
              {
                id: "new-note",
                label: "New note…",
                icon: ICONS.plus,
                shortcut: "⌘N",
                run: newNote,
              },
              {
                id: "browse-notes",
                label: "Browse notes",
                icon: ICONS.list,
                shortcut: "⌘P",
                run: browse,
              },
            ]
          : mode === "tasks"
            ? [
                { id: "new-task", label: "New task", icon: ICONS.plus, run: addNew },
                ...(taskChoices.length > 1
                  ? [
                      {
                        id: "task-source",
                        label: "Show tasks from…",
                        icon: ICONS.tasks,
                        run: () => {
                          closeOverlays();
                          taskMenu = true;
                        },
                      },
                    ]
                  : []),
              ]
            : mode === "calendar"
              ? [{ id: "new-event", label: "New event", icon: ICONS.plus, run: addNew }]
              : mode === "browser"
                ? [
                    {
                      id: "go-to-address",
                      label: "Go to address…",
                      icon: ICONS.browser,
                      run: () => askBrowser("focus"),
                    },
                    {
                      id: "reload-page",
                      label: "Reload page",
                      icon: ICONS.reload,
                      run: () => askBrowser("reload"),
                    },
                  ]
                : [
                    { id: "new-card", label: "New note card", icon: ICONS.plus, run: addNew },
                    {
                      id: "add-image",
                      label: "Add image…",
                      icon: ICONS.image,
                      run: () => askCanvas("image"),
                    },
                    {
                      id: "fit-canvas",
                      label: "Fit everything in view",
                      icon: ICONS.fit,
                      run: () => askCanvas("fit"),
                    },
                    {
                      id: "clear-canvas",
                      label: "Clear canvas",
                      icon: ICONS.clear,
                      run: () => askCanvas("clear"),
                    },
                  ];
    const views = MODES.map((m, n) => ({
      id: `view-${m}`,
      label: `Go to ${LABELS[m]}`,
      icon: ICONS[m === "notes" ? "notes" : m],
      shortcut: `⌘${n + 1}`,
      run: () => setMode(m),
      m,
    }))
      .filter((v) => v.m !== mode)
      .map(({ m: _m, ...action }) => action);
    // Making a task in a task app is offered from every view, without leaving it.
    const task: PanelAction[] = !canCreateTask
      ? []
      : [
          {
            id: "create-task",
            label: "Create task in task app…",
            icon: ICONS.tasks,
            run: () => {
              closeOverlays();
              taskDialog = true;
            },
          },
        ];
    return [...own, ...task, ...views];
  });

  /** Installed apps that match what is typed in the action panel. */
  async function appRows(query: string): Promise<PanelAction[]> {
    const apps = await searchApps(query).catch(() => []);
    return apps.map((app) => ({
      id: `app:${app.path}`,
      label: app.name,
      icon: ICONS.app,
      section: "Applications",
      appPath: app.path,
      run: () => void launchApp(app.path),
    }));
  }

  async function launchApp(path: string) {
    problem = null;
    try {
      await openApp(path);
      // The app has the screen now; the floating window gets out of its way.
      void quickHide();
    } catch (e) {
      problem = `Couldn't open the app: ${String(e)}`;
    }
  }

  /** The view menu is open. */
  let viewMenu = $state(false);
  /** Where the browser puts its buttons and address bar: the window's top bar. */
  let browserSlot = $state<HTMLElement | null>(null);

  function setMode(next: Mode) {
    mode = next;
    listOpen = false;
    actionsOpen = false;
    viewMenu = false;
    if (next === "notes") void loadVaultNotes();
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // No storage: the choice lasts until the app quits.
    }
  }
  /** Something that went wrong (say, the main window couldn't be opened), shown under the bar. */
  let problem = $state<string | null>(null);

  const title = $derived(all.find((i) => i.key === chatKey)?.title ?? "New chat");
  const noteTitle = $derived(noteTarget ? noteName(noteTarget.path) : "Floating note");

  /** A note is being created, so a second Enter or click doesn't make another. */
  let creating = false;

  async function createNote(vault: Vault, name: string) {
    if (creating) return;
    creating = true;
    createError = null;
    try {
      const path = await obsidianCreateNote(vault.id, name);
      const note = { rootId: vault.rootId, path, vault: vault.name };
      vaultNotes = [...vaultNotes, note];
      chooseNote(note);
    } catch (e) {
      createError = String(e);
    } finally {
      creating = false;
    }
  }

  async function refresh() {
    try {
      all = sidebarItems(await listChats());
    } catch {
      // Not in the app, or the libraries can't be read: the list stays as it was.
    }
  }

  function open(key: string | undefined) {
    // Opening a chat (one handed over from the app, say) shows it, not the note.
    setMode("chat");
    chatKey = key;
    generation++;
    listOpen = false;
  }

  /** Only one of the chat or note list, the ⌘K panel and the view menu is open at a time. */
  function closeOverlays() {
    listOpen = false;
    actionsOpen = false;
    viewMenu = false;
    taskMenu = false;
  }

  function toggleList() {
    const opening = !listOpen;
    closeOverlays();
    listOpen = opening;
    createError = null;
    if (listOpen) {
      void (mode === "notes" ? loadVaultNotes() : refresh());
    }
  }

  function onChatKey(key: string) {
    // The view made a chat for the first message; follow it so later messages continue it.
    chatKey = key;
    void refresh();
  }

  async function openInApp() {
    problem = null;
    try {
      await openInMainWindow(chatKey ?? null);
    } catch (e) {
      problem = `Couldn't open the main window: ${String(e)}`;
    }
  }

  /** The pointer is over the window while it isn't the active one (see `onQuickPointer`). */
  let pointerOver = $state(false);
  /** Whether this is the active window: it looks plainer when it isn't. */
  let focused = $state(typeof document === "undefined" || document.hasFocus());

  onMount(() => {
    void checkTaskApps();
    const scope = createScope();
    const keep = scope.keep;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A quick action handed its chat over ("Continue in floating chat").
    keep(
      onFloatingOpenChat((key) => {
        open(key);
        void refresh();
      }),
    );
    // A desktop shortcut asked for one of the views (`local-chat --note`).
    keep(
      onFloatingOpenMode((view) => {
        const next = MODES.find((m) => m === view);
        if (next) setMode(next);
      }),
    );
    // An inactive window gets no hover from the system; the app says when the pointer is over it.
    keep(onQuickPointer((over) => (pointerOver = over)));
    // The model in this chat closed the window (its close_window tool).
    keep(
      onQuickClose((label) => {
        if (label === "quick") void quickHide();
      }),
    );
    // Chats change from any window (and the assistant), so keep the list current.
    keep(
      onChatFileChanged(() => {
        clearTimeout(timer);
        timer = setTimeout(() => void refresh(), 600);
      }),
    );
    void refresh();
    void loadVaultNotes();
    // After a reload the window's web view may still be the bar's height from the browser view.
    if (mode !== "browser") void floatBrowserHide().catch(() => {});
    return () => {
      clearTimeout(timer);
      scope.dispose();
    };
  });

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      // Esc closes the action panel, then the view menu, then the chat list, then the window.
      if (actionsOpen) actionsOpen = false;
      else if (sideChat?.close()) {
        // The side chat closes first.
      } else if (listOpen) listOpen = false;
      else void quickHide();
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      toggleActions();
    } else if ((event.metaKey || event.ctrlKey) && /^[1-6]$/.test(event.key)) {
      event.preventDefault();
      setMode(MODES[Number(event.key) - 1] ?? "chat");
    } else if (
      (mode === "chat" || mode === "notes") &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "n"
    ) {
      event.preventDefault();
      if (mode === "chat") open(undefined);
      else newNote();
    } else if (
      (mode === "chat" || mode === "notes") &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "p"
    ) {
      event.preventDefault();
      browse();
    }
  }
</script>

<svelte:window
  {onkeydown}
  onfocus={() => (focused = true)}
  onblur={() => (focused = false)}
  onpointerdowncapture={(e) => {
    const target = e.target as Element;
    // A click anywhere but the list or the button that opens it closes the list.
    if (listOpen && !target.closest?.(".drop, .chooser")) listOpen = false;
  }}
/>

{#snippet menuIcon(item: MenuItem)}
  {@render modeIcon(item.id as Mode)}
{/snippet}

{#snippet modeIcon(which: Mode)}
  <svg viewBox="0 0 16 16" aria-hidden="true">
    {#if which === "chat"}
      <path
        d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"
      />
    {:else if which === "notes"}
      <path d="M4 2h6l3 3v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM6 8h4M6 11h4" />
    {:else if which === "tasks"}
      <path d="M3 4.5l1.2 1.2L6.5 3.4M3 10.5l1.2 1.2 2.3-2.3M9 5h4M9 11h4" />
    {:else if which === "canvas"}
      <path d={ICONS.canvas} />
    {:else if which === "browser"}
      <path d={ICONS.browser} />
    {:else}
      <path
        d="M3.5 3.5h9a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM2.5 7h11M5.5 2v3M10.5 2v3"
      />
    {/if}
  </svg>
{/snippet}

<div
  class="panel"
  class:over={pointerOver}
  class:focused
  class:browsing={mode === "browser" && browserTone !== null}
>
  <div
    class="bar"
    class:tone-light={mode === "browser" && browserTone === "light"}
    class:tone-dark={mode === "browser" && browserTone === "dark"}
    data-tauri-drag-region="deep"
  >
    <!-- Room for the window's traffic lights, drawn by macOS over the corner. -->
    <span class="lights" aria-hidden="true"></span>
    {#if mode === "browser"}
      <!-- The browser's buttons and address bar go here. -->
      <div class="browser-slot" bind:this={browserSlot} data-tauri-drag-region="false"></div>
    {:else}
      <span class="spacer" data-tauri-drag-region></span>
    {/if}
    {#if mode === "chat" || (mode === "notes" && hasVaults)}
      <div class="choice">
        <button
          type="button"
          class="chooser"
          aria-haspopup="listbox"
          aria-expanded={listOpen}
          aria-label={mode === "chat" ? "Choose a chat" : "Choose a note"}
          onclick={toggleList}
        >
          <span class="name">{mode === "chat" ? title : noteTitle}</span>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
        </button>
      </div>
    {/if}
    {#if mode === "tasks" && taskChoices.length > 0}
      {@const now = taskChoices.find((c) => c.id === taskCurrent) ?? taskChoices[0]}
      <!-- The title, as the note view has it: a menu of where tasks come from, or just the word
           "Checklist" while there is nothing else to choose. -->
      <div class="choice">
        {#if taskChoices.length > 1}
          <button
            type="button"
            class="chooser"
            aria-haspopup="menu"
            aria-expanded={taskMenu}
            aria-label="Show tasks from"
            onclick={() => {
              const opening = !taskMenu;
              closeOverlays();
              taskMenu = opening;
            }}
          >
            <span class="name">{now?.label}</span>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
          </button>
          {#if taskMenu}
            <MenuList
              label="Show tasks from"
              placement="below-center"
              glass
              ignore=".choice"
              onclose={() => (taskMenu = false)}
              items={taskChoices.map((c) => ({
                label: c.label,
                checked: taskCurrent === c.id,
                onselect: () => (taskView = c.id),
              }))}
            />
          {/if}
        {:else}
          <span class="chooser plain"><span class="name">{now?.label}</span></span>
        {/if}
      </div>
    {/if}
    {#if mode !== "browser"}
      <span class="spacer" data-tauri-drag-region></span>
    {/if}
    <div class="views">
      <button
        type="button"
        class="view"
        aria-haspopup="menu"
        aria-expanded={viewMenu}
        aria-label="View"
        title={`View: ${LABELS[mode]}`}
        onclick={() => {
          const opening = !viewMenu;
          closeOverlays();
          viewMenu = opening;
        }}
      >
        {@render modeIcon(mode)}
      </button>
      {#if viewMenu}
        <MenuList
          label="View"
          glass
          ignore=".views"
          onclose={() => (viewMenu = false)}
          items={MODES.map((m, n) => ({
            id: m,
            label: LABELS[m],
            hint: `⌘${n + 1}`,
            checked: mode === m,
            icon: menuIcon,
            onselect: () => setMode(m),
          }))}
        />
      {/if}
    </div>
    <div class="pill" role="toolbar" aria-label="Window actions">
      <button
        type="button"
        class="icon"
        aria-label="Actions"
        aria-expanded={actionsOpen}
        title="Actions (⌘K)"
        onclick={toggleActions}
      >
        <span class="cmd" aria-hidden="true">⌘</span>
      </button>
      <button
        type="button"
        class="icon"
        aria-label={ADD[mode].label}
        title={ADD[mode].key ? `${ADD[mode].label} (${ADD[mode].key})` : ADD[mode].label}
        onclick={addNew}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
      </button>
      {#if mode === "chat"}
        <button
          type="button"
          class="icon"
          aria-label="Open in app"
          title="Open this chat in the main window"
          onclick={openInApp}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3H13v7.5M13 3 3.5 12.5" /></svg>
        </button>
      {/if}
    </div>
  </div>
  {#if mode === "notes" && listOpen}
    <NotePicker
      notes={vaultNotes}
      current={noteTarget}
      vaults={approvedVaults}
      error={createError}
      onchoose={chooseNote}
      oncreate={(vault, name) => void createNote(vault, name)}
    />
  {/if}
  {#if mode === "chat" && problem && !listOpen}
    <div class="drop">
      {#if problem}
        <p class="problem" role="alert">
          {problem}
          <button type="button" onclick={() => (problem = null)}>Dismiss</button>
        </p>
      {/if}
    </div>
  {/if}
  {#if mode === "chat" && listOpen}
    <ChatPicker
      {items}
      current={chatKey}
      onchoose={(key) => {
        open(key);
      }}
    />
  {/if}
  <!-- The chat stays mounted while you write a note, so a reply in progress carries on. -->
  <div class="body" hidden={mode !== "chat"}>
    {#key `${generation}:${chatKey ?? ""}`}
      <ChatView chatId={chatKey} quick {onChatKey} />
    {/key}
  </div>
  {#if mode === "notes"}
    <div class="body">
      {#key noteTarget ? `${noteTarget.rootId}/${noteTarget.path}` : ""}
        <NotesPad
          bind:this={notesPad}
          onask={(quote) => sideChat?.ask(quote)}
          target={noteTarget ? { library: noteTarget.rootId, path: noteTarget.path } : null}
        />
      {/key}
    </div>
  {:else if mode === "tasks"}
    <div class="body">
      <TasksPad
        bind:this={tasksPad}
        addRequest={addTaskRequest}
        view={taskView}
        onchoices={(found, now) => ((taskChoices = found), (taskCurrent = now))}
      />
    </div>
  {:else if mode === "calendar"}
    <div class="body"><CalendarPad addRequest={addEventRequest} /></div>
  {:else if mode === "canvas"}
    <div class="body"><CanvasPad command={canvasCommand} /></div>
  {:else if mode === "browser"}
    <div class="body">
      <BrowserPad
        host={browserSlot}
        covered={actionsOpen || viewMenu || taskMenu || listOpen}
        command={browserCommand}
        bind:tone={browserTone}
      />
    </div>
  {/if}
  <SideChat
    bind:this={sideChat}
    context={sideText}
    label={sideLabel}
    visible={hasSide}
    onedit={mode === "notes"
      ? (edit) => notesPad?.applyEdit(edit.find, edit.replace) ?? "missing"
      : undefined}
  />
  {#if actionsOpen}
    <ActionPanel actions={panelActions} more={appRows} onclose={() => (actionsOpen = false)} />
  {/if}
</div>

{#if taskDialog}
  <TaskDialog
    quote=""
    onClose={() => (taskDialog = false)}
    onCreated={(issue) => {
      taskDialog = false;
      toast(`Created ${issue.identifier}: ${issue.title}`);
    }}
  />
{/if}

<style>
  /* Fills the window, whose size you set by dragging its edges. */
  .panel {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    background: var(--color-panel-glass);
  }
  /* The header floats over the top of the chat with nothing behind it: the messages scroll
     beneath it, fading out at the edge. */
  /* A page is open under the browser view's bar: the page shows through, so the panel adds no
     glass of its own. */
  .panel.browsing {
    background: transparent;
  }
  .bar {
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    z-index: var(--z-raised);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--size-quick-bar);
    padding: var(--space-0) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .lights {
    flex: none;
    width: var(--size-quick-lights);
    align-self: stretch;
  }
  /* The lights' room is wider than the lights, so the browser's buttons slide in toward them. */
  .browser-slot {
    margin-left: calc(-1 * var(--space-4));
    display: flex;
    flex: 1 1 0;
    min-width: 0;
    align-self: stretch;
    align-items: center;
  }
  .spacer {
    flex: 1 1 0;
    min-width: 0;
    align-self: stretch;
  }
  /* The title gives way first when the window is narrow; the buttons never shrink. */
  .chooser {
    display: flex;
    flex: 0 1 auto;
    min-width: 0;
    align-items: center;
    gap: var(--space-1);
    max-width: var(--size-switch-max);
    padding: var(--space-1) var(--space-2);
    /* The highlight holds the label and the chevron, but the label is what sits in the middle:
       the button moves right by half of what the chevron takes, which is there even while it
       is faint. */
    translate: calc((var(--size-icon) + var(--space-1)) / 2) 0;
    font: inherit;
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
    background: none;
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  /* A hovered button gets a lifted fill and no outline, as in Linear. */
  .chooser:hover,
  .chooser[aria-expanded="true"] {
    background: var(--color-glass-lift);
  }
  .chooser .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chooser svg {
    flex: none;
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* Like Raycast's floating note: with the pointer outside the window, active or not, it is just
     its text and the title is faint; under the pointer it shows its buttons and traffic lights,
     and the title is full. An inactive window's buttons are plainer than an active one's. */
  .chooser .name {
    transition: color var(--duration-normal);
  }
  .panel:not(.over):not(:hover):not(:has(.bar :focus-visible)) .chooser .name {
    color: var(--color-text-faint);
  }
  .panel:not(.focused) .view,
  .panel:not(.focused) .pill,
  .panel:not(.focused) :global(.launch) {
    --color-glass-outline: transparent;
    --shadow-glass: none;
  }
  /* Two icons in a rounded track, the chosen one raised, like Claude's mode switch. */
  /* The buttons are there only while the pointer is over the window (or a key put focus on
     one), so an idle window is just its text. The title stays. */
  /* The browser's arrows go by the pointer the app tracks (`.over`) alone: an unfocused window
     is never sent the pointer leaving, so `:hover` can stay set after it has gone. */
  .views,
  .pill,
  .chooser svg,
  .browser-slot :global(.steps) {
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--duration-normal);
  }
  .panel:hover .views,
  .panel:hover .pill,
  .panel:hover .chooser svg,
  .panel.over .views,
  .panel.over .pill,
  .panel.over .chooser svg,
  .panel:hover :global(.launch),
  .panel.over :global(.launch),
  .panel :global(.launch:focus-visible),
  .panel :global(.launch[aria-expanded="true"]),
  .panel.over .browser-slot :global(.steps),
  .bar:has(:focus-visible) .views,
  .bar:has(:focus-visible) .pill,
  .bar:has(:focus-visible) .chooser svg,
  /* `:global`, because the focused control may be BrowserPad's, which this file's scope class
     doesn't reach. */
  .bar:has(:global(:focus-visible)) .browser-slot :global(.steps) {
    opacity: 1;
    pointer-events: auto;
  }
  /* One button for the view, with a menu of the four. */
  .views {
    position: relative;
    flex: none;
  }
  .view {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    height: var(--space-8);
    padding: var(--space-0) var(--space-2);
    /* Muted like the buttons beside it, and in full colour under the pointer. */
    color: var(--color-text-muted);
    /* Frosted glass, like the pill beside it. */
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-outline);
    border-radius: var(--radius-full);
    box-shadow: var(--shadow-glass);
    cursor: pointer;
    transition:
      color var(--duration-fast),
      background var(--duration-fast);
  }
  .view svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* Centred on the window itself: the lights on one side and the buttons on the other take
     different room, so centring between them would sit it off to one side. */
  .choice {
    position: absolute;
    inset: var(--space-0);
    display: flex;
    align-items: center;
    width: fit-content;
    max-width: calc(100% - var(--size-quick-lights) * 4);
    margin-inline: auto;
  }
  /* With nothing to choose, the title is only a word. */
  .chooser.plain {
    cursor: default;
    translate: none;
  }
  .chooser.plain:hover {
    background: none;
  }
  /* A column, so the chat's message list takes whatever height the window has (the chat sizes
     itself with flex, not a fixed height) and the message box stays at the bottom when you drag
     the window shorter. */
  .body {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
  }
  .body[hidden] {
    display: none;
  }
  .pill {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1);
    /* Frosted glass, so what scrolls underneath is blurred out. */
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-outline);
    border-radius: var(--radius-full);
    box-shadow: var(--shadow-glass);
  }
  .icon {
    display: grid;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-full);
    cursor: pointer;
    transition:
      color var(--duration-fast),
      background var(--duration-fast);
  }
  .cmd {
    font-size: var(--font-size-md);
    line-height: var(--line-height-tight);
  }
  .icon:hover {
    color: var(--color-text);
    background: var(--color-glass-lift);
  }
  .view:hover,
  .view[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-glass-lift);
  }
  .icon svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .problem {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
  }
  .problem button {
    font: inherit;
    font-size: var(--font-size-xs);
    color: inherit;
    background: none;
    border: none;
    cursor: pointer;
    text-decoration: underline;
  }
  /* The error banner drops down over the chat from under the floating header, so
     the message box stays put however short you make the window; they scroll within it. */
  .drop {
    position: absolute;
    top: var(--size-quick-bar);
    right: var(--space-0);
    left: var(--space-0);
    z-index: var(--z-popover);
    max-height: calc(100% - var(--size-quick-bar));
    overflow-y: auto;
    background: var(--color-surface);
    box-shadow: var(--shadow-md);
  }
</style>
