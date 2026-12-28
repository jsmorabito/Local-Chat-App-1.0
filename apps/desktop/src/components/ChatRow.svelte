<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { ChatActivity } from "../lib/activity";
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
    setChatProject,
    setPinned,
    trashChat,
  } from "../lib/chatActions";
  import { keyOf } from "../lib/chats";
  import { openInFloating } from "../lib/backend";
  import MenuList, { type MenuEntry } from "./ui/MenuList.svelte";
  import { projectMenu } from "../lib/projectMenu";
  import { ensureProjectId, type LoadedProject } from "../lib/projects";
  import { projectOf } from "../lib/sidebarGroups";
  import { projectFolderOf } from "@local-chat/chat-format";

  /** What happened to a chat, so the sidebar can refresh and follow it if it is the open one. */
  export interface ChatChange {
    kind: "pinned" | "archived" | "channel" | "renamed" | "moved" | "deleted" | "project";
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
    /** A reply is being written (pulsing dot) or finished while the chat wasn't open (still dot). */
    activity?: ChatActivity;
    /** Libraries a chat can be moved to (every library, with its label). */
    libraries: { id: string; label: string }[];
    /** Projects the chat can be added to. */
    projects?: LoadedProject[];
    onChanged: (change: ChatChange) => void;
    onError: (message: string) => void;
  }
  let {
    item,
    label,
    nested = false,
    active,
    activity = null,
    libraries,
    projects = [],
    onChanged,
    onError,
  }: Props = $props();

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

  const project = $derived(projectOf(item, projects));
  // A chat kept in the project's own folder belongs to it wherever its frontmatter points.
  const inItsFolder = $derived(
    !!project &&
      project.libraryId === item.libraryId &&
      projectFolderOf(item.path)?.folder === project.folder,
  );

  const toProject = (to: LoadedProject | null) =>
    run(async () => {
      await setChatProject(ref, to && { id: await ensureProjectId(to), name: to.name });
      return { kind: "project", from: item.key };
    });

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

  const menuItems = $derived<MenuEntry[]>([
    { label: "Open in floating window", hint: "F", onselect: openFloating },
    { type: "separator" },
    ...(!archived && !channel && !main
      ? [{ label: pinned ? "Unpin" : "Pin", hint: "P", onselect: togglePin }]
      : []),
    ...(!archived && !main
      ? [
          {
            label: channel ? "Remove from channels" : "Make channel",
            hint: "C",
            onselect: toggleChannel,
          },
        ]
      : []),
    ...(!main
      ? [
          { label: "Rename", hint: "R", onselect: startRename },
          { label: archived ? "Unarchive" : "Archive", hint: "A", onselect: toggleArchive },
        ]
      : []),
    ...(!main
      ? [
          { type: "separator" as const },
          ...projectMenu(
            projects,
            project,
            toProject,
            inItsFolder ? undefined : () => toProject(null),
          ),
        ]
      : []),
    ...(targets.length > 0
      ? [
          { type: "separator" as const },
          { type: "heading" as const, label: "Move to" },
          ...targets.map((lib) => ({ label: lib.label, onselect: () => moveTo(lib.id) })),
        ]
      : []),
    { type: "separator" },
    { label: "Delete", hint: "D", danger: true, onselect: remove },
  ]);

  function onkeydown(event: KeyboardEvent) {
    if (!menuOpen) return;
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

<svelte:window {onkeydown} />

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
        <Icon name="hash" />
      {/if}
      <span class="title" class:unreadable={item.unreadable}>{label ?? item.title}</span>
      {#if activity}
        <span
          class="activity"
          class:running={activity === "running"}
          role="img"
          aria-label={activity === "running" ? "Replying" : "New reply"}
        ></span>
      {/if}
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
      <Icon name="ellipsis" />
    </button>
  {/if}
  {#if menuOpen}
    <MenuList
      label={`Actions for ${item.title}`}
      {at}
      ignore={row}
      items={menuItems}
      onclose={() => (menuOpen = false)}
    />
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
  .row a:has(.activity) {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .row a:has(.activity) .title {
    flex: 1;
    min-width: 0;
  }
  .activity {
    flex: none;
    width: var(--size-activity-dot);
    height: var(--size-activity-dot);
    background: var(--color-accent);
    border-radius: var(--radius-full);
  }
  .activity.running {
    animation: activity-pulse var(--duration-pulse) ease-in-out infinite;
  }
  /* The ⋯ button takes this spot while you point at the row. */
  .row:hover .activity,
  .row:focus-within .activity,
  .row.open .activity {
    visibility: hidden;
  }
  @keyframes activity-pulse {
    0%,
    100% {
      opacity: 0.3;
    }
    50% {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .activity.running {
      animation: none;
    }
  }
  .row.nested a {
    display: flex;
    align-items: center;
    gap: var(--space-2);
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
  .more :global(svg) {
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
</style>
