<script lang="ts">
  import { CHATS_CHANGED, LIBRARIES_CHANGED, listChats, onChatFileChanged } from "../lib/backend";
  import { sidebarItems, type LibraryProblem, type SidebarItem } from "../lib/chatList";
  import { loadProjects, type LoadedProject } from "../lib/projects";
  import { href, type Route } from "../lib/router";
  import { groupByProject, projectOptions as toProjectOptions } from "../lib/sidebarGroups";
  import SearchPanel from "./SearchPanel.svelte";

  interface Props {
    route: Route;
    onNewChat: () => void;
  }
  let { route, onNewChat }: Props = $props();

  let items = $state<SidebarItem[]>([]);
  let problems = $state<LibraryProblem[]>([]);
  let loaded = $state(false);
  let error = $state<string | null>(null);

  let projects = $state<LoadedProject[]>([]);

  async function refresh() {
    // Projects are only for grouping: without them, the list still works.
    void loadProjects()
      .then((r) => (projects = r.projects))
      .catch(() => (projects = []));
    try {
      const list = await listChats();
      items = sidebarItems(list);
      problems = list.problems;
      error = null;
    } catch (e) {
      error = String(e);
    } finally {
      loaded = true;
    }
  }

  $effect(() => {
    void refresh();
    // File watching arrives in task 3.3; until then, reload when libraries change or the
    // window regains focus.
    window.addEventListener(LIBRARIES_CHANGED, refresh);
    window.addEventListener(CHATS_CHANGED, refresh);
    // Outside edits (titles, new or deleted chats): refresh, coalescing bursts.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopWatching: (() => void) | undefined;
    let cancelled = false;
    void onChatFileChanged(() => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 200);
    }).then((unlisten) => {
      if (cancelled) unlisten();
      else stopWatching = unlisten;
    });
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stopWatching?.();
      window.removeEventListener(LIBRARIES_CHANGED, refresh);
      window.removeEventListener(CHATS_CHANGED, refresh);
      window.removeEventListener("focus", refresh);
    };
  });

  const activeKey = $derived(route.name === "chat" ? route.chatId : undefined);
  let searching = $state(false);
  const libraryOptions = $derived(
    [...new Map(items.map((i) => [i.libraryId, i.libraryLabel])).entries()].map(([id, label]) => ({
      id,
      label,
    })),
  );
  const projectOptions = $derived(toProjectOptions(projects, items));
  const grouped = $derived(groupByProject(items, projects));
</script>

<nav class="sidebar" aria-label="Chats">
  <div class="top">
    <span class="app-name">Local Chat</span>
  </div>

  <SearchPanel
    libraries={libraryOptions}
    projects={projectOptions}
    {activeKey}
    onActiveChange={(a) => (searching = a)}
  />

  <div class="nav">
    <button type="button" class="nav-item" onclick={onNewChat}>
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
      New chat
    </button>
    <a
      class="nav-item"
      href={href({ name: "projects" })}
      aria-current={route.name === "projects" ? "page" : undefined}
    >
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M4 20h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-8l-2-3H4a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1z"
        />
      </svg>
      Projects
    </a>
  </div>

  <div class="chats" hidden={searching}>
    {#each problems as problem (problem.libraryId)}
      <p class="problem" role="status">{problem.message}</p>
    {/each}
    {#if error}
      <p class="problem" role="alert">{error}</p>
    {/if}
    {#if loaded && items.length === 0}
      <p class="empty">No chats yet.</p>
    {/if}
    {#snippet chatItem(item: SidebarItem)}
      <li>
        <a
          href={href({ name: "chat", chatId: item.key })}
          aria-current={activeKey === item.key ? "page" : undefined}
          title={item.path}
        >
          <span class="title" class:unreadable={item.unreadable}>{item.title}</span>
          <span class="meta">
            <span class="library">{item.libraryLabel}</span>
            {#if item.branchCount > 1}<span class="branches">{item.branchCount} branches</span>{/if}
          </span>
        </a>
      </li>
    {/snippet}
    {#each grouped.groups as g (g.key)}
      <details class="group" open>
        <summary>
          <span class="group-name">{g.project.name}</span>
          <a class="group-link" href={href({ name: "projects", project: g.key })}>Project</a>
        </summary>
        <ul aria-label={`Chats in ${g.project.name}`}>
          {#each g.items as item (item.key)}
            {@render chatItem(item)}
          {/each}
        </ul>
      </details>
    {/each}
    {#if grouped.groups.length > 0 && grouped.rest.length > 0}
      <p class="group-name rest">Other chats</p>
    {/if}
    <ul aria-label="Chat list">
      {#each grouped.rest as item (item.key)}
        {@render chatItem(item)}
      {/each}
    </ul>
  </div>

  <div class="bottom">
    <a
      href={href({ name: "settings" })}
      aria-current={route.name === "settings" ? "page" : undefined}>Settings</a
    >
  </div>
</nav>

<style>
  .sidebar {
    display: flex;
    flex-direction: column;
    height: 100%;
    padding-top: var(--size-titlebar);
    background: var(--color-bg-subtle);
    border-right: var(--border-width) solid var(--color-border);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
  }
  .app-name {
    font-weight: var(--font-weight-semibold);
  }
  .nav {
    display: flex;
    flex-direction: column;
    padding: var(--space-2) var(--space-4) var(--space-0);
  }
  .nav-item {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    padding: var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    text-decoration: none;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .nav-item:hover {
    background: var(--color-surface);
  }
  .nav-item[aria-current="page"] {
    background: var(--color-accent-subtle);
  }
  .icon {
    flex: none;
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .chats {
    flex: 1;
    overflow-y: auto;
    padding: var(--space-2) var(--space-4);
  }
  .chats ul {
    list-style: none;
    margin: var(--space-0);
    padding: var(--space-0);
  }
  .chats a {
    display: block;
    padding: var(--space-2);
    border-radius: var(--radius-md);
    color: var(--color-text);
    text-decoration: none;
  }
  .chats a:hover {
    background: var(--color-surface);
  }
  .chats a[aria-current="page"] {
    background: var(--color-accent-subtle);
  }
  .title {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--font-size-sm);
  }
  .title.unreadable {
    color: var(--color-text-faint);
    font-style: italic;
  }
  .meta {
    display: flex;
    gap: var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .library {
    padding: var(--space-0) var(--space-1);
    background: var(--color-bg);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .problem {
    margin: var(--space-0) var(--space-0) var(--space-2);
    padding: var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-warning);
    background: var(--color-warning-subtle);
    border-radius: var(--radius-sm);
  }
  .empty {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-faint);
  }
  .group summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-2) var(--space-1);
    cursor: pointer;
  }
  .group-name {
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-muted);
  }
  .rest {
    margin: var(--space-2) var(--space-0) var(--space-1);
    padding: var(--space-0) var(--space-2);
  }
  .group-link {
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    text-decoration: none;
  }
  .bottom {
    display: flex;
    gap: var(--space-4);
    padding: var(--space-3) var(--space-4);
    border-top: var(--border-width) solid var(--color-border);
  }
  .bottom a {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-decoration: none;
  }
  .bottom a[aria-current="page"],
  .bottom a:hover {
    color: var(--color-text);
  }
</style>
