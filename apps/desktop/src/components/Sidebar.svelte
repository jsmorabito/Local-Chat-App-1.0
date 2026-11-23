<script lang="ts">
  import {
    CHATS_CHANGED,
    LIBRARIES_CHANGED,
    getSettings,
    listChats,
    onChatFileChanged,
  } from "../lib/backend";
  import { sidebarItems, type LibraryProblem, type SidebarItem } from "../lib/chatList";
  import { loadProjects, type LoadedProject } from "../lib/projects";
  import { href, type Route } from "../lib/router";
  import { groupByProject, projectOptions as toProjectOptions } from "../lib/sidebarGroups";
  import { splitChats } from "../lib/chatActions";
  import ChatRow, { type ChatChange } from "./ChatRow.svelte";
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
  /** Every library, with or without chats, for "Move to" in a chat's menu. */
  let allLibraries = $state<{ id: string; label: string }[]>([]);

  async function refresh() {
    // Projects are only for grouping: without them, the list still works.
    void loadProjects()
      .then((r) => (projects = r.projects))
      .catch(() => (projects = []));
    void getSettings()
      .then((r) => (allLibraries = r.settings.libraries.map((l) => ({ id: l.id, label: l.label }))))
      .catch(() => {});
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
  let searchOpen = $state(false);
  const libraryOptions = $derived(
    [...new Map(items.map((i) => [i.libraryId, i.libraryLabel])).entries()].map(([id, label]) => ({
      id,
      label,
    })),
  );
  const projectOptions = $derived(toProjectOptions(projects, items));
  const sections = $derived(splitChats(items));
  const grouped = $derived(groupByProject(sections.rest, projects));
  let showArchived = $state(false);

  /** A chat was pinned, archived, renamed, moved or deleted: refresh, and follow it if it's open. */
  function changed(change: ChatChange) {
    if (activeKey === change.from) {
      if (change.to) location.hash = href({ name: "chat", chatId: change.to });
      else if (change.kind === "deleted" || change.kind === "archived") onNewChat();
    }
    void refresh();
  }
</script>

<nav class="sidebar" aria-label="Chats">
  <div class="scroll">
    <div class="nav">
      <button type="button" class="nav-item" onclick={onNewChat}>
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        New chat
      </button>
      <button
        type="button"
        class="nav-item"
        aria-expanded={searchOpen}
        onclick={() => (searchOpen = !searchOpen)}
      >
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" />
        </svg>
        Search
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

    {#if searchOpen}
      <SearchPanel
        libraries={libraryOptions}
        projects={projectOptions}
        {activeKey}
        onActiveChange={(a) => (searching = a)}
      />
    {/if}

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
        <ChatRow
          {item}
          active={activeKey === item.key}
          libraries={allLibraries}
          onChanged={changed}
          onError={(message) => (error = message)}
        />
      {/snippet}
      {#if sections.pinned.length > 0}
        <details class="group" open>
          <summary><span class="group-name">Pinned</span></summary>
          <ul aria-label="Pinned chats">
            {#each sections.pinned as item (item.key)}
              {@render chatItem(item)}
            {/each}
          </ul>
        </details>
      {/if}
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
      {#if sections.archived.length > 0}
        <button
          type="button"
          class="archived-toggle"
          aria-expanded={showArchived}
          onclick={() => (showArchived = !showArchived)}
        >
          {showArchived ? "Hide" : "Show"} archived ({sections.archived.length})
        </button>
        {#if showArchived}
          <ul aria-label="Archived chats">
            {#each sections.archived as item (item.key)}
              {@render chatItem(item)}
            {/each}
          </ul>
        {/if}
      {/if}
    </div>
  </div>

  <div class="bottom">
    <a
      class="nav-item"
      href={href({ name: "settings" })}
      aria-current={route.name === "settings" ? "page" : undefined}
    >
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path
          d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
        />
      </svg>
      Settings</a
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
  .nav {
    display: flex;
    flex-direction: column;
    padding: var(--space-2) var(--space-4);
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
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .chats {
    padding: var(--space-2) var(--space-4);
  }
  .chats ul {
    list-style: none;
    margin: var(--space-0);
    padding: var(--space-0);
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
  .archived-toggle {
    margin-top: var(--space-3);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    background: none;
    border: none;
    cursor: pointer;
  }
  .archived-toggle:hover {
    color: var(--color-text);
  }
  .bottom {
    flex-shrink: 0;
    padding: var(--space-2) var(--space-4);
    border-top: var(--border-width) solid var(--color-border);
  }
</style>
