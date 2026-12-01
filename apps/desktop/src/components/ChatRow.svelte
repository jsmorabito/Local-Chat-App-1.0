<script lang="ts">
  import { href } from "../lib/router";
  import type { SidebarItem } from "../lib/chatList";
  import {
    isArchived,
    isChannel,
    isMain,
    isPinned,
    moveChat,
    renameChat,
    setArchived,
    setChannel,
    setPinned,
    trashChat,
  } from "../lib/chatActions";
  import { keyOf } from "../lib/chats";
  import { openInFloating } from "../lib/backend";

  /** What happened to a chat, so the sidebar can refresh and follow it if it is the open one. */
  export interface ChatChange {
    kind: "pinned" | "archived" | "channel" | "renamed" | "moved" | "deleted";
    /** The chat's key before. */
    from: string;
    /** Its key after, when that changed (a rename or move). */
    to?: string;
  }

  interface Props {
    item: SidebarItem;
    /** Shown instead of the title (the main thread is shown as "Everything"). */
    label?: string | undefined;
    /** A channel row: a # icon, and a branch count only when there is more than one. */
    nested?: boolean;
    active: boolean;
    /** Libraries a chat can be moved to (every library, with its label). */
    libraries: { id: string; label: string }[];
    onChanged: (change: ChatChange) => void;
    onError: (message: string) => void;
  }
  let { item, label, nested = false, active, libraries, onChanged, onError }: Props = $props();

  let menuOpen = $state(false);
  let at = $state({ x: 0, y: 0 });
  let renaming = $state(false);
  let draft = $state("");
  let busy = false;
  let row: HTMLElement | undefined = $state(undefined);
  let field: HTMLInputElement | undefined = $state(undefined);

  const pinned = $derived(isPinned(item));
  const archived = $derived(isArchived(item));
  const channel = $derived(isChannel(item));
  /** The main thread ("Everything"): it stays, so it can't be a channel, renamed or archived. */
  const main = $derived(isMain(item));
  const targets = $derived(libraries.filter((l) => l.id !== item.libraryId));
  const ref = $derived({ libraryId: item.libraryId, path: item.path });

  function openMenu(event: MouseEvent) {
    const button = event.currentTarget as HTMLElement;
    const box = button.getBoundingClientRect();
    // Below the button, right edges lined up; flipped above when it would run off the screen.
    const room = window.innerHeight - box.bottom;
    at = {
      x: Math.max(8, box.right - 192),
      y: room < 320 ? Math.max(8, box.top - 300) : box.bottom + 4,
    };
    menuOpen = !menuOpen;
  }

  async function run(work: () => Promise<ChatChange | null>) {
    if (busy) return;
    busy = true;
    menuOpen = false;
    try {
      const change = await work();
      if (change) onChanged(change);
    } catch (e) {
      onError(`Couldn't change “${item.title}”: ${String(e)}`);
    } finally {
      busy = false;
    }
  }

  const togglePin = () =>
    run(async () => {
      await setPinned(ref, !pinned);
      return { kind: "pinned", from: item.key };
    });

  const toggleChannel = () =>
    run(async () => {
      await setChannel(ref, !channel);
      return { kind: "channel", from: item.key };
    });

  const toggleArchive = () =>
    run(async () => {
      await setArchived(ref, !archived);
      return { kind: "archived", from: item.key };
    });

  const moveTo = (libraryId: string) =>
    run(async () => {
      const moved = await moveChat(ref, libraryId);
      return { kind: "moved", from: item.key, to: keyOf(moved) };
    });

  const remove = () => {
    menuOpen = false;
    const ok = confirm(
      `Delete “${item.title}”? It moves to the library's .trash folder, where you can recover it.`,
    );
    if (!ok) return;
    return run(async () => {
      await trashChat(ref);
      return { kind: "deleted", from: item.key };
    });
  };

  /** Shows the chat in the floating window, over everything else. */
  function openFloating() {
    menuOpen = false;
    openInFloating(item.key).catch((e) =>
      onError(`Couldn't open “${item.title}” in the floating window: ${String(e)}`),
    );
  }

  function startRename() {
    menuOpen = false;
    draft = item.title;
    renaming = true;
  }

  $effect(() => {
    if (renaming && field) {
      field.focus();
      field.select();
    }
  });

  async function commitRename() {
    if (!renaming) return;
    renaming = false;
    const title = draft.trim();
    if (!title || title === item.title) return;
    await run(async () => {
      const renamed = await renameChat(ref, title);
      return { kind: "renamed", from: item.key, to: keyOf(renamed) };
    });
  }

  function onkeydown(event: KeyboardEvent) {
    if (!menuOpen) return;
    if (event.key === "Escape") {
      menuOpen = false;
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "f") openFloating();
    else if (key === "p" && !archived && !channel && !main) void togglePin();
    else if (key === "c" && !archived && !main) void toggleChannel();
    else if (key === "r" && !main) startRename();
    else if (key === "a" && !main) void toggleArchive();
    else if (key === "d") void remove();
    else return;
    event.preventDefault();
  }
</script>

<!-- Closes on any press outside the row, and when the window loses focus. -->
<svelte:window
  {onkeydown}
  onpointerdowncapture={(e) => {
    if (menuOpen && !row?.contains(e.target as Node)) menuOpen = false;
  }}
  onblur={() => (menuOpen = false)}
/>

<li class="row" class:open={menuOpen} class:nested bind:this={row}>
  {#if renaming}
    <input
      class="rename"
      aria-label="Chat title"
      bind:this={field}
      bind:value={draft}
      onblur={commitRename}
      onkeydown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          renaming = false;
          e.stopPropagation();
        }
      }}
    />
  {:else}
    <a
      href={href({ name: "chat", chatId: item.key })}
      aria-current={active ? "page" : undefined}
      title={item.path}
    >
      {#if nested}
        <svg class="hash" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 9h15M4 15h15M10 4 8 20M16 4l-2 16" />
        </svg>
      {/if}
      <span class="title" class:unreadable={item.unreadable}>{label ?? item.title}</span>
      <!-- No library tag: every chat is on this computer for now (until there are cloud chats). -->
      {#if item.branchCount > 1}<span class="meta"
          ><span class="branches">{item.branchCount} branches</span></span
        >{/if}
    </a>
    <button
      type="button"
      class="more"
      aria-label={`Actions for ${item.title}`}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onclick={openMenu}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
        <circle cx="3" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle
          cx="13"
          cy="8"
          r="1.3"
        />
      </svg>
    </button>
  {/if}
  {#if menuOpen}
    <div class="menu" role="menu" style:left={`${at.x}px`} style:top={`${at.y}px`}>
      <button type="button" role="menuitem" onclick={openFloating}>
        Open in floating window<kbd>F</kbd>
      </button>
      <hr />
      {#if !archived && !channel && !main}
        <button type="button" role="menuitem" onclick={togglePin}>
          {pinned ? "Unpin" : "Pin"}<kbd>P</kbd>
        </button>
      {/if}
      {#if !archived && !main}
        <button type="button" role="menuitem" onclick={toggleChannel}>
          {channel ? "Remove from channels" : "Make channel"}<kbd>C</kbd>
        </button>
      {/if}
      {#if !main}
        <button type="button" role="menuitem" onclick={startRename}>Rename<kbd>R</kbd></button>
        <button type="button" role="menuitem" onclick={toggleArchive}>
          {archived ? "Unarchive" : "Archive"}<kbd>A</kbd>
        </button>
      {/if}
      {#if targets.length > 0}
        <hr />
        <p class="label">Move to</p>
        {#each targets as lib (lib.id)}
          <button type="button" role="menuitem" onclick={() => moveTo(lib.id)}>{lib.label}</button>
        {/each}
      {/if}
      <hr />
      <button type="button" role="menuitem" class="danger" onclick={remove}>
        Delete<kbd>D</kbd>
      </button>
    </div>
  {/if}
</li>

<style>
  .row {
    position: relative;
    list-style: none;
  }
  /* Grey until you point at it, like the help button; the open chat stays at full strength. */
  .row a {
    display: block;
    padding: var(--space-2);
    color: var(--color-text-muted);
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  .row a:hover,
  .row a:focus-visible,
  .row.open a {
    color: var(--color-text);
    background: var(--color-surface);
  }
  /* The open chat: a neutral fill, a step stronger than the hover's. */
  .row a[aria-current="page"] {
    color: var(--color-text);
    background: var(--color-border);
  }
  .title {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--font-size-sm);
  }
  /* The title runs to the row's edge; while the ⋯ button shows, it fades out under it. */
  .row:hover .title,
  .row:focus-within .title,
  .row.open .title {
    text-overflow: clip;
    mask-image: var(--size-fade-under-button);
  }
  .title.unreadable {
    color: var(--color-text-faint);
    font-style: italic;
  }
  .row.nested a {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .hash {
    flex: none;
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
  }
  .row.nested .title {
    flex: 1;
    min-width: 0;
  }
  .meta {
    display: flex;
    gap: var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .more {
    position: absolute;
    top: var(--space-2);
    right: var(--space-2);
    display: grid;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-sm);
    opacity: 0;
    cursor: pointer;
  }
  .more svg {
    width: var(--size-icon);
    height: var(--size-icon);
  }
  /* Shown on hover, on keyboard focus, and while its menu is open. */
  .row:hover .more,
  .row:focus-within .more,
  .more[aria-expanded="true"] {
    opacity: 1;
  }
  .more:hover,
  .more[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-bg);
  }
  .rename {
    width: 100%;
    padding: var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-accent);
    border-radius: var(--radius-md);
  }
  .menu {
    position: fixed;
    /* Above the rows after this one, which are positioned too and would paint over it. */
    z-index: var(--z-menu);
    min-width: var(--size-menu-min);
    padding: var(--space-1);
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  .menu button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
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
  .menu button:hover,
  .menu button:focus-visible {
    background: var(--color-bg-subtle);
  }
  .menu button.danger {
    color: var(--color-danger);
  }
  .menu kbd {
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .menu hr {
    margin: var(--space-1) var(--space-0);
    border: none;
    border-top: var(--border-width) solid var(--color-border);
  }
  .menu .label {
    margin: var(--space-0);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
</style>
