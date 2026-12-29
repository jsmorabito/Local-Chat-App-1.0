<script lang="ts">
  // A Claude Code session in the sidebar's chat list: a code icon tells it from your own chats,
  // and a dot says when it is working, waiting for you or finished.
  import ActivityDot from "./ActivityDot.svelte";
  import Icon from "./Icon.svelte";
  import MenuList, { type MenuEntry } from "./ui/MenuList.svelte";
  import type { CodeChatStatus, CodeChatSummary } from "../lib/backend";
  import {
    codeChats,
    finishedAt,
    openChosen,
    seeCodeChat,
    askedAt,
    dismissQuestion,
    setCodeChatMark,
  } from "../lib/codeChats.svelte";
  import { projectMenu } from "../lib/projectMenu";
  import { ensureProjectId, type LoadedProject } from "../lib/projects";
  import { href } from "../lib/router";
  import { codeProjectId, folderProject } from "../lib/sidebarGroups";

  interface Props {
    session: CodeChatSummary;
    status?: CodeChatStatus | undefined;
    active: boolean;
    /** The matching words, in search results. */
    snippet?: string | undefined;
    /** Given, the row has a menu to pin it or add it to one of these. */
    projects?: LoadedProject[] | undefined;
    onChanged?: (() => void) | undefined;
    onError?: ((message: string) => void) | undefined;
  }
  let { session, status, active, snippet, projects, onChanged, onError }: Props = $props();

  let menuOpen = $state(false);
  let at = $state({ x: 0, y: 0 });
  let row: HTMLElement | undefined = $state(undefined);
  const mark = $derived(codeChats.marks[session.id]);
  const projectId = $derived(codeProjectId(session, codeChats.marks));
  const project = $derived(projectId ? projects?.find((p) => p.id === projectId) : undefined);

  function openMenu(event: MouseEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    // Below the button, right edges lined up; moved up enough to stay on screen, with room for
    // the list of projects.
    at = {
      x: Math.max(8, box.right - 192),
      y: Math.max(8, Math.min(box.bottom + 4, window.innerHeight - 320)),
    };
    menuOpen = !menuOpen;
  }

  async function change(work: () => Promise<void>) {
    menuOpen = false;
    try {
      await work();
      onChanged?.();
    } catch (e) {
      onError?.(`Couldn't change “${session.title}”: ${String(e)}`);
    }
  }

  const menuItems = $derived<MenuEntry[]>([
    // With another app chosen for clicks, this is the way to the page here.
    ...(codeChats.openIn
      ? [
          {
            label: "Read in Interfacer",
            onselect: () => {
              menuOpen = false;
              location.hash = href({ name: "code", session: session.id });
            },
          },
        ]
      : []),
    // For one you have already read somewhere else, such as the Claude app.
    ...(askedAt(session.id) !== undefined
      ? [
          {
            label: "Dismiss question dot",
            onselect: () => {
              menuOpen = false;
              dismissQuestion(session.id);
            },
          },
        ]
      : []),
    ...(askedAt(session.id) === undefined && finishedAt(session.id) !== undefined
      ? [
          {
            label: "Dismiss finished dot",
            onselect: () => {
              menuOpen = false;
              seeCodeChat(session.id);
            },
          },
        ]
      : []),
    {
      label: mark?.pinned ? "Unpin" : "Pin",
      onselect: () => void change(() => setCodeChatMark(session.id, { pinned: !mark?.pinned })),
    },
    { type: "separator" },
    ...projectMenu(
      projects ?? [],
      project,
      (to) =>
        void change(async () =>
          setCodeChatMark(session.id, { project: await ensureProjectId(to) }),
        ),
      () =>
        void change(() =>
          // In a linked folder, leaving has to be said; otherwise the folder puts it back.
          setCodeChatMark(session.id, {
            project: folderProject(session.folder, codeChats.marks) ? "none" : "",
          }),
        ),
    ),
  ]);
</script>

<li class:open={menuOpen} bind:this={row}>
  <a
    href={href({ name: "code", session: session.id })}
    onclick={(e) => openChosen(e, session.id)}
    aria-current={active ? "page" : undefined}
    title={`${session.title}\n${session.folder}`}
  >
    <Icon name="code" size="var(--size-icon-sm)" />
    <span class="words">
      <span class="title">{session.title}</span>
      {#if snippet !== undefined}
        <span class="meta">{session.project}</span>
        {#if snippet}<span class="meta">{snippet}</span>{/if}
      {/if}
    </span>
    {#if status === "busy"}
      <ActivityDot state="running" label="Working" />
    {:else if status === "waiting"}
      <ActivityDot state="waiting" label="Waiting for you" />
    {:else if askedAt(session.id) !== undefined}
      <ActivityDot state="waiting" label="Asked you a question" />
    {:else if finishedAt(session.id) !== undefined}
      <ActivityDot state="finished" label="Finished" />
    {/if}
  </a>
  {#if projects}
    <button
      type="button"
      class="more"
      aria-label={`Actions for ${session.title}`}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onclick={openMenu}
    >
      <Icon name="ellipsis" />
    </button>
  {/if}
  {#if menuOpen}
    <MenuList
      label={`Actions for ${session.title}`}
      {at}
      ignore={row}
      items={menuItems}
      onclose={() => (menuOpen = false)}
    />
  {/if}
</li>

<style>
  li {
    position: relative;
    list-style: none;
  }
  a {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  a:hover,
  a:focus-visible,
  .open a {
    color: var(--color-text);
    background: var(--color-surface);
  }
  a[aria-current="page"] {
    color: var(--color-text);
    background: var(--color-border);
  }
  .words {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .title,
  .meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  /* The ⋯ button, as on your chats' rows: it shows while you point at the row, and the title
     fades out under it. */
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
  li:hover .more,
  li:focus-within .more,
  li.open .more {
    opacity: 1;
  }
  .more:hover,
  .more:focus-visible {
    color: var(--color-text);
    background: var(--color-border);
  }
  li:has(.more):hover .title,
  li:has(.more):focus-within .title,
  li.open .title {
    text-overflow: clip;
    mask-image: var(--size-fade-under-button);
  }
  li:has(.more):hover :global(.activity-dot),
  li:has(.more):focus-within :global(.activity-dot),
  li.open :global(.activity-dot) {
    visibility: hidden;
  }
</style>
