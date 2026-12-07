<script lang="ts">
  import { onMount } from "svelte";
  import { createScope } from "../lib/scope";
  import ChatView from "./ChatView.svelte";
  import NotesPad from "./NotesPad.svelte";
  import TasksPad from "./TasksPad.svelte";
  import CalendarPad from "./CalendarPad.svelte";
  import {
    listChats,
    onChatFileChanged,
    onFloatingOpenChat,
    onQuickClose,
    obsidianCreateNote,
    obsidianNotes,
    obsidianVaults,
    onQuickPointer,
    openInMainWindow,
    quickHide,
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
  let query = $state("");
  /** Where the mode choice is kept between launches. */
  const MODE_KEY = "floating-chat-mode";
  type Mode = "chat" | "notes" | "tasks" | "calendar";
  const MODES: Mode[] = ["chat", "notes", "tasks", "calendar"];
  const LABELS: Record<Mode, string> = {
    chat: "Chat",
    notes: "Notes",
    tasks: "Tasks",
    calendar: "Calendar",
  };
  const HEADINGS = { notes: "Notes", tasks: "Tasks", calendar: "Calendar" } as const;
  /** Chat, a note, your tasks or your calendar; the window opens in whichever you left it. */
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
    query = "";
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

  /** The view menu is open. */
  let viewMenu = $state(false);

  function setMode(next: Mode) {
    mode = next;
    listOpen = false;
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
  let search: HTMLInputElement | undefined = $state(undefined);

  const title = $derived(all.find((i) => i.key === chatKey)?.title ?? "New chat");
  const noteTitle = $derived(noteTarget ? noteName(noteTarget.path) : "Floating note");
  const shownNotes = $derived(
    vaultNotes
      .filter((n) => `${n.vault} ${n.path}`.toLowerCase().includes(query.trim().toLowerCase()))
      .slice(0, 60),
  );
  const shown = $derived(
    items.filter((i) => i.title.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 40),
  );

  /** The name to create a note under: what you searched for. */
  const newName = $derived(query.trim());
  /** The vaults that don't already have a note with that name. */
  const createIn = $derived(
    newName
      ? approvedVaults.filter(
          (v) =>
            !vaultNotes.some(
              (n) =>
                n.rootId === v.rootId &&
                noteName(n.path).toLowerCase() === newName.replace(/\.md$/i, "").toLowerCase(),
            ),
        )
      : [],
  );

  async function createNote(vault: Vault) {
    createError = null;
    try {
      const path = await obsidianCreateNote(vault.id, newName);
      const note = { rootId: vault.rootId, path, vault: vault.name };
      vaultNotes = [...vaultNotes, note];
      chooseNote(note);
    } catch (e) {
      createError = String(e);
    }
  }

  /** Up and down arrows walk the list from the search box; up from the first row goes back. */
  function walkList(event: KeyboardEvent) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const picker = (event.currentTarget as Element).closest(".picker");
    const rows = [...(picker?.querySelectorAll<HTMLElement>("li button") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = at + (event.key === "ArrowDown" ? 1 : -1);
    event.preventDefault();
    if (next < 0) picker?.querySelector("input")?.focus();
    else rows[Math.min(next, rows.length - 1)]?.focus();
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
    query = "";
  }

  function toggleList() {
    listOpen = !listOpen;
    createError = null;
    if (listOpen) {
      void (mode === "notes" ? loadVaultNotes() : refresh());
      queueMicrotask(() => search?.focus());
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
    return () => {
      clearTimeout(timer);
      scope.dispose();
    };
  });

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      // Esc closes the view menu, then the chat list, then the window.
      if (viewMenu) viewMenu = false;
      else if (listOpen) listOpen = false;
      else void quickHide();
    } else if ((event.metaKey || event.ctrlKey) && /^[1-4]$/.test(event.key)) {
      event.preventDefault();
      setMode(MODES[Number(event.key) - 1] ?? "chat");
    } else if (
      mode === "chat" &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "n"
    ) {
      event.preventDefault();
      open(undefined);
    }
  }
</script>

<svelte:window
  {onkeydown}
  onfocus={() => (focused = true)}
  onblur={() => (focused = false)}
  onpointerdowncapture={(e) => {
    if (viewMenu && !(e.target as Element).closest?.(".views")) viewMenu = false;
  }}
/>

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
    {:else}
      <path
        d="M3.5 3.5h9a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM2.5 7h11M5.5 2v3M10.5 2v3"
      />
    {/if}
  </svg>
{/snippet}

<div class="panel" class:over={pointerOver} class:focused>
  <div class="bar" data-tauri-drag-region="deep">
    <!-- Room for the window's traffic lights, drawn by macOS over the corner. -->
    <span class="lights" aria-hidden="true"></span>
    <span class="spacer" data-tauri-drag-region></span>
    {#if mode === "chat" || (mode === "notes" && hasVaults)}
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
    {:else}
      <span class="heading">{HEADINGS[mode]}</span>
    {/if}
    <span class="spacer" data-tauri-drag-region></span>
    <div class="views">
      <button
        type="button"
        class="view"
        aria-haspopup="menu"
        aria-expanded={viewMenu}
        aria-label="View"
        title={`View: ${LABELS[mode]}`}
        onclick={() => (viewMenu = !viewMenu)}
      >
        {@render modeIcon(mode)}
        <svg class="caret" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </button>
      {#if viewMenu}
        <div class="view-menu" role="menu" aria-label="View">
          {#each MODES as m, n (m)}
            <button
              type="button"
              role="menuitemradio"
              aria-checked={mode === m}
              class:on={mode === m}
              onclick={() => setMode(m)}
            >
              {@render modeIcon(m)}
              <span>{LABELS[m]}</span>
              <kbd>⌘{n + 1}</kbd>
            </button>
          {/each}
        </div>
      {/if}
    </div>
    {#if mode === "chat"}
      <div class="pill" role="toolbar" aria-label="Window actions">
        <button
          type="button"
          class="icon"
          aria-label="New chat"
          title="New chat (⌘N)"
          onclick={() => open(undefined)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
        </button>
        <button
          type="button"
          class="icon"
          aria-label="Open in app"
          title="Open this chat in the main window"
          onclick={openInApp}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3H13v7.5M13 3 3.5 12.5" /></svg>
        </button>
      </div>
    {/if}
  </div>
  {#if mode === "notes" && listOpen}
    <div class="drop">
      <div class="picker">
        <input
          bind:this={search}
          bind:value={query}
          type="search"
          placeholder="Search notes"
          aria-label="Search notes"
          autocomplete="off"
          spellcheck="false"
          onkeydown={walkList}
        />
        <ul role="listbox" aria-label="Notes" tabindex="-1" onkeydown={walkList}>
          <li>
            <button
              type="button"
              role="option"
              aria-selected={noteTarget === null}
              class:current={noteTarget === null}
              onclick={() => chooseNote(null)}
            >
              <span class="t">Floating note</span>
            </button>
          </li>
          {#each shownNotes as note (`${note.rootId}/${note.path}`)}
            {@const current = noteTarget?.rootId === note.rootId && noteTarget.path === note.path}
            <li>
              <button
                type="button"
                role="option"
                aria-selected={current}
                class:current
                onclick={() => chooseNote(note)}
              >
                <span class="t">{noteName(note.path)}</span>
                <span class="when">{note.vault}</span>
              </button>
            </li>
          {:else}
            <li class="none">No notes match.</li>
          {/each}
          {#each createIn as vault (vault.id)}
            <li>
              <button type="button" class="create" onclick={() => void createNote(vault)}>
                <span class="t">Create “{newName}”</span>
                <span class="when">
                  {vault.name}{vault.newNoteFolder ? ` / ${vault.newNoteFolder}` : ""}
                </span>
              </button>
            </li>
          {/each}
          {#if newName && !hasVaults}
            <li class="none">Allow a vault in Settings › Obsidian to create notes.</li>
          {/if}
        </ul>
        {#if createError}<p class="problem" role="alert">{createError}</p>{/if}
      </div>
    </div>
  {/if}
  {#if mode === "chat" && (problem || listOpen)}
    <div class="drop">
      {#if problem}
        <p class="problem" role="alert">
          {problem}
          <button type="button" onclick={() => (problem = null)}>Dismiss</button>
        </p>
      {/if}
      {#if listOpen}
        <div class="picker">
          <input
            bind:this={search}
            bind:value={query}
            type="search"
            placeholder="Search chats"
            aria-label="Search chats"
            autocomplete="off"
            spellcheck="false"
            onkeydown={walkList}
          />
          <ul role="listbox" aria-label="Chats" tabindex="-1" onkeydown={walkList}>
            <li>
              <button
                type="button"
                role="option"
                aria-selected={chatKey === undefined}
                onclick={() => open(undefined)}
              >
                ＋ New chat
              </button>
            </li>
            {#each shown as item (item.key)}
              <li>
                <button
                  type="button"
                  role="option"
                  aria-selected={item.key === chatKey}
                  class:current={item.key === chatKey}
                  onclick={() => open(item.key)}
                >
                  <span class="t">{item.title}</span>
                  <span class="when">{new Date(item.updated).toLocaleDateString()}</span>
                </button>
              </li>
            {:else}
              <li class="none">No chats match.</li>
            {/each}
          </ul>
        </div>
      {/if}
    </div>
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
          target={noteTarget ? { library: noteTarget.rootId, path: noteTarget.path } : null}
        />
      {/key}
    </div>
  {:else if mode === "tasks"}
    <div class="body"><TasksPad /></div>
  {:else if mode === "calendar"}
    <div class="body"><CalendarPad /></div>
  {/if}
</div>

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
    font: inherit;
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
    background: none;
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .chooser:hover,
  .chooser[aria-expanded="true"] {
    background: var(--color-bg-subtle);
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
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .heading {
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
  }
  /* Like Raycast's floating note: with the pointer outside the window, active or not, it is just
     its text and the title is faint; under the pointer it shows its buttons and traffic lights,
     and the title is full. An inactive window's buttons are plainer than an active one's. */
  .chooser .name,
  .heading {
    transition: color var(--duration-normal);
  }
  .panel:not(.over):not(:hover):not(:has(.bar :focus-visible)) .chooser .name,
  .panel:not(.over):not(:hover):not(:has(.bar :focus-visible)) .heading {
    color: var(--color-text-faint);
  }
  .panel:not(.focused) .view,
  .panel:not(.focused) .pill {
    background: transparent;
    border: var(--border-width) solid var(--color-border);
  }
  /* Two icons in a rounded track, the chosen one raised, like Claude's mode switch. */
  /* The buttons are there only while the pointer is over the window (or a key put focus on
     one), so an idle window is just its text. The title stays. */
  .views,
  .pill,
  .chooser svg {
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
  .bar:has(:focus-visible) .views,
  .bar:has(:focus-visible) .pill,
  .bar:has(:focus-visible) .chooser svg {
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
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .view svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .view .caret {
    color: var(--color-text-muted);
  }
  .view-menu {
    position: absolute;
    top: 100%;
    right: var(--space-0);
    z-index: var(--z-menu);
    display: flex;
    flex-direction: column;
    min-width: var(--size-menu-min);
    margin-top: var(--space-1);
    padding: var(--space-1);
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  .view-menu button {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .view-menu button:hover,
  .view-menu button:focus-visible {
    background: var(--color-bg-subtle);
  }
  .view-menu button.on {
    color: var(--color-accent);
  }
  .view-menu span {
    flex: 1;
  }
  .view-menu kbd {
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .view-menu svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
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
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-full);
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
  }
  .icon:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .icon svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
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
  /* The error banner and chat list drop down over the chat from under the floating header, so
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
  .picker {
    padding: var(--space-2) var(--space-3);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .picker input {
    width: 100%;
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .picker ul {
    max-height: var(--size-picker-max);
    margin: var(--space-2) var(--space-0) var(--space-0);
    padding: var(--space-0);
    overflow-y: auto;
    list-style: none;
  }
  .picker li button {
    display: flex;
    justify-content: space-between;
    gap: var(--space-3);
    width: 100%;
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .picker li button:hover,
  .picker li button:focus-visible,
  .picker li button.current {
    background: var(--color-bg-subtle);
  }
  .picker li button:focus-visible {
    outline: var(--border-width) solid var(--color-accent);
    outline-offset: calc(var(--border-width) * -1);
  }
  .picker .t {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .picker .when {
    flex: none;
    color: var(--color-text-faint);
  }
  .picker .none {
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
</style>
