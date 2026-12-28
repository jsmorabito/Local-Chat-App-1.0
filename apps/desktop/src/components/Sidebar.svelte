<script lang="ts">
  import Icon from "./Icon.svelte";
  import HelpMenu from "./HelpMenu.svelte";
  import CodeChatRow from "./CodeChatRow.svelte";
  import { codeChats, watchCodeChats } from "../lib/codeChats.svelte";
  import {
    CHATS_CHANGED,
    EXPERIMENTS_CHANGED,
    LIBRARIES_CHANGED,
    chatLibraries,
    getSettings,
    listChats,
    onChatFileChanged,
  } from "../lib/backend";
  import { sidebarItems, type LibraryProblem, type SidebarItem } from "../lib/chatList";
  import { loadProjects, type LoadedProject } from "../lib/projects";
  import { href, type Route } from "../lib/router";
  import { groupByProject, projectOptions as toProjectOptions } from "../lib/sidebarGroups";
  import { splitChats } from "../lib/chatActions";
  import { MAIN_TAG, TOPIC_TAG } from "../lib/quickThread";
  import { createChatFile, keyOf } from "../lib/chats";
  import { activityOf, onActivity, setViewing } from "../lib/activity";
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

  /** The Code, Dashboard, Channels and scheduled tasks switches (Settings › General › Experimental); all start off. */
  let showSchedules = $state(false);
  let showDashboard = $state(false);
  let showCode = $state(false);
  let showChannels = $state(false);

  // Code chats sit in the chat list, mixed with your own by when they were last used. There can
  // be hundreds, so only the latest show until you ask for more.
  const CODE_PAGE = 30;
  let codeShown = $state(CODE_PAGE);
  $effect(() => {
    if (showCode) return watchCodeChats();
  });
  const activeCode = $derived(route.name === "code" ? route.session : undefined);

  async function refresh() {
    // Projects are only for grouping: without them, the list still works.
    void loadProjects()
      .then((r) => (projects = r.projects))
      .catch(() => (projects = []));
    void getSettings()
      .then((r) => {
        allLibraries = chatLibraries(r.settings.libraries).map((l) => ({
          id: l.id,
          label: l.label,
        }));
        showSchedules = r.settings.experimental?.schedules === true;
        showDashboard = r.settings.experimental?.dashboard === true;
        showChannels = r.settings.experimental?.channels === true;
        showCode = r.settings.experimental?.codeChats === true;
      })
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
    window.addEventListener(EXPERIMENTS_CHANGED, refresh);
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
      window.removeEventListener(EXPERIMENTS_CHANGED, refresh);
      window.removeEventListener("focus", refresh);
    };
  });

  const activeKey = $derived(route.name === "chat" ? route.chatId : undefined);
  // The dots beside chats that are replying or have finished since you last looked.
  let activityTick = $state(0);
  $effect(() => onActivity(() => activityTick++));
  $effect(() => setViewing(activeKey));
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
  const mixed = $derived(
    [
      ...grouped.rest.map((chat) => ({ key: chat.key, at: chat.updated, chat, code: null })),
      ...(showCode ? codeChats.sessions.slice(0, codeShown) : []).map((code) => ({
        key: `code:${code.id}`,
        at: Date.parse(code.updated ?? "") || 0,
        chat: null,
        code,
      })),
    ].sort((a, b) => b.at - a.at),
  );
  const channelGroups = $derived(groupByProject(sections.channels, projects));
  let showArchived = $state(false);
  let showHelpers = $state(false);

  // Making a channel: a name typed in place, then a new chat file tagged as a channel.
  let naming = $state(false);
  let channelName = $state("");
  let nameField: HTMLInputElement | undefined = $state(undefined);
  $effect(() => {
    if (naming) nameField?.focus();
  });

  /** The main thread is made the first time it is opened, then it is always there. */
  let creatingMain = false;
  async function openMain() {
    if (sections.main || creatingMain) return;
    creatingMain = true;
    try {
      const library = allLibraries[0]?.id ?? items[0]?.libraryId;
      if (!library) throw new Error("Add a chat folder in Settings first");
      const open = await createChatFile(library, { title: "Main", tags: [MAIN_TAG] });
      await refresh();
      location.hash = href({ name: "chat", chatId: keyOf(open.ref) });
    } catch (e) {
      error = `Couldn't create the main thread: ${String(e)}`;
    } finally {
      creatingMain = false;
    }
  }

  async function createChannel() {
    const name = channelName.trim();
    naming = false;
    channelName = "";
    if (!name) return;
    try {
      const library = allLibraries[0]?.id ?? items[0]?.libraryId;
      if (!library) throw new Error("Add a chat folder in Settings first");
      const open = await createChatFile(library, { title: name, tags: [TOPIC_TAG] });
      await refresh();
      location.hash = href({ name: "chat", chatId: keyOf(open.ref) });
    } catch (e) {
      error = `Couldn't create the channel: ${String(e)}`;
    }
  }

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
  <div class="scroll autohide-scroll">
    <div class="nav">
      <button type="button" class="nav-item" onclick={onNewChat}>
        <Icon name="plus" />
        New chat
      </button>
      <button
        type="button"
        class="nav-item"
        aria-expanded={searchOpen}
        onclick={() => (searchOpen = !searchOpen)}
      >
        <Icon name="search" />
        Search
      </button>
      <a
        class="nav-item"
        href={href({ name: "projects" })}
        aria-current={route.name === "projects" ? "page" : undefined}
      >
        <Icon name="folder" />
        Projects
      </a>
      <a
        class="nav-item"
        href={href({ name: "artifacts" })}
        aria-current={route.name === "artifacts" ? "page" : undefined}
      >
        <Icon name="panels-top-left" />
        Artifacts
      </a>
      {#if showCode}
        <a
          class="nav-item"
          href={href({ name: "code" })}
          aria-current={route.name === "code" && !route.session ? "page" : undefined}
        >
          <Icon name="square-terminal" />
          New code chat
        </a>
      {/if}
      {#if showSchedules}
        <a
          class="nav-item"
          href={href({ name: "schedules" })}
          aria-current={route.name === "schedules" ? "page" : undefined}
        >
          <Icon name="clock" />
          Schedules
        </a>
      {/if}
      {#if showDashboard}
        <a
          class="nav-item"
          href={href({ name: "dashboard" })}
          aria-current={route.name === "dashboard" ? "page" : undefined}
        >
          <Icon name="layout-grid" />
          Dashboard
        </a>
      {/if}
    </div>

    {#if searchOpen}
      <SearchPanel
        code={showCode}
        {activeCode}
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
      {#if showCode && codeChats.error}
        <p class="problem" role="alert">{codeChats.error}</p>
      {/if}
      {#if loaded && items.length === 0 && !(showCode && codeChats.sessions.length > 0)}
        <p class="empty">No chats yet.</p>
      {/if}
      {#snippet chatItem(item: SidebarItem, label?: string, nested = false)}
        <ChatRow
          {item}
          {label}
          {nested}
          active={activeKey === item.key}
          activity={activityTick >= 0 && activeKey !== item.key ? activityOf(item.key) : null}
          libraries={allLibraries}
          onChanged={changed}
          onError={(message) => (error = message)}
        />
      {/snippet}
      <!-- Like Claude Duet: "Everything" is the main thread, with channels nested under it and
           project folders holding their own channels. -->
      {#if showChannels}
        <details class="group duet" open>
          <summary><span class="group-name">Channels</span></summary>
          {#if sections.main}
            <ul class="everything" aria-label="Everything">
              {@render chatItem(sections.main, "Everything", true)}
            </ul>
          {:else}
            <button type="button" class="nav-item everything-start" onclick={openMain}>
              <Icon name="hash" />
              Everything
            </button>
          {/if}
          <ul class="nested-list" aria-label="Channels">
            {#each channelGroups.rest as item (item.key)}
              {@render chatItem(item, undefined, true)}
            {/each}
          </ul>
          {#each channelGroups.groups as g (g.key)}
            <details class="folder" open>
              <summary>
                <Icon name="folder" />
                <span class="folder-name">{g.project.name}</span>
              </summary>
              <ul class="nested-list" aria-label={`Channels in ${g.project.name}`}>
                {#each g.items as item (item.key)}
                  {@render chatItem(item, undefined, true)}
                {/each}
              </ul>
            </details>
          {/each}
          {#if naming}
            <input
              class="channel-name"
              aria-label="Channel name"
              placeholder="Channel name"
              bind:this={nameField}
              bind:value={channelName}
              onblur={createChannel}
              onkeydown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                else if (e.key === "Escape") {
                  channelName = "";
                  e.currentTarget.blur();
                }
              }}
            />
          {:else}
            <button type="button" class="nav-item new-channel" onclick={() => (naming = true)}>
              <Icon name="plus" />
              Add channel
            </button>
          {/if}
        </details>
      {/if}
      <details class="group" open>
        <summary><span class="group-name">Chats</span></summary>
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
          {#each mixed as row (row.key)}
            {#if row.chat}
              {@render chatItem(row.chat)}
            {:else}
              <CodeChatRow
                session={row.code}
                status={codeChats.status[row.code.id]}
                active={activeCode === row.code.id}
              />
            {/if}
          {/each}
        </ul>
        {#if showCode && codeChats.sessions.length > codeShown}
          <button type="button" class="archived-toggle" onclick={() => (codeShown += CODE_PAGE)}>
            Show more code chats ({codeChats.sessions.length - codeShown})
          </button>
        {/if}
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
        {#if sections.helpers.length > 0}
          <button
            type="button"
            class="archived-toggle"
            aria-expanded={showHelpers}
            onclick={() => (showHelpers = !showHelpers)}
          >
            {showHelpers ? "Hide" : "Show"} helper chats ({sections.helpers.length})
          </button>
          {#if showHelpers}
            <ul aria-label="Helper chats">
              {#each sections.helpers as item (item.key)}
                {@render chatItem(item)}
              {/each}
            </ul>
          {/if}
        {/if}
      </details>
    </div>
  </div>

  <div class="bottom">
    <HelpMenu current={route.name === "settings"} />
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
  .duet {
    padding-bottom: var(--space-2);
  }
  .folder summary {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2);
    font-size: var(--font-size-sm);
    cursor: pointer;
  }
  .new-channel {
    color: var(--color-text-muted);
  }
  .channel-name {
    box-sizing: border-box;
    width: 100%;
    margin-bottom: var(--space-1);
    padding: var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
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
