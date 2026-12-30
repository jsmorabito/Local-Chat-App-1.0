<script lang="ts">
  import Icon from "./Icon.svelte";
  import HelpMenu from "./HelpMenu.svelte";
  import CodeChatRow from "./CodeChatRow.svelte";
  import MenuList, { type MenuEntry } from "./ui/MenuList.svelte";
  import { DEFAULT_VIEW, VIEW_CHOICES, loadView, saveView } from "../lib/sidebarView";
  import { codeChats, setCodeChatMark, watchCodeChats } from "../lib/codeChats.svelte";
  import { projectMenu } from "../lib/projectMenu";
  import {
    chooseCodeFolder,
    chatsChanged,
    CHATS_CHANGED,
    EXPERIMENTS_CHANGED,
    LIBRARIES_CHANGED,
    chatLibraries,
    getSettings,
    listChats,
    onChatFileChanged,
    type CodeChatSummary,
  } from "../lib/backend";
  import { sidebarItems, type LibraryProblem, type SidebarItem } from "../lib/chatList";
  import { ensureProjectId, loadProjects, type LoadedProject } from "../lib/projects";
  import { href, type Route } from "../lib/router";
  import {
    groupByProject,
    projectOptions as toProjectOptions,
    sidebarRows,
    FOLDER_MARK,
    type SidebarRow,
  } from "../lib/sidebarGroups";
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
  let showCoding = $state(false);
  let showChannels = $state(false);

  // Code chats sit in the chat list with your own. There can be hundreds, so only the latest
  // show until you ask for more.
  const CODE_PAGE = 10;
  let codeShown = $state(CODE_PAGE);
  $effect(() => {
    if (showCode) return watchCodeChats();
  });
  const activeCode = $derived(route.name === "code" ? route.session : undefined);

  /** Pick a folder and open a new chat that works in it. */
  async function newCodingChat() {
    try {
      const library = allLibraries[0];
      if (!library) throw new Error("Add a chat folder in Settings › Libraries first");
      const folder = await chooseCodeFolder();
      if (!folder) return;
      const created = await createChatFile(library.id, {
        title: `Coding in ${folder.label}`,
        codeFolder: folder.id,
        permissionMode: "manual",
      });
      chatsChanged();
      location.hash = href({ name: "chat", chatId: keyOf(created.ref) });
    } catch (e) {
      error = `Couldn't start the coding chat: ${String(e)}`;
    }
  }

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
        showCoding = r.settings.experimental?.codingAgent === true;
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
  // Group, sort and filter the chat list.
  let view = $state(loadView());
  let viewOpen = $state(false);
  let viewButton: HTMLButtonElement | undefined = $state(undefined);
  let viewAt = $state({ x: 0, y: 0 });
  function openView() {
    const box = viewButton!.getBoundingClientRect();
    // Under the button, moved up if the choices wouldn't fit below it.
    viewAt = {
      x: Math.max(8, box.right - 192),
      y: Math.max(8, Math.min(box.bottom + 4, window.innerHeight - 360)),
    };
    viewOpen = !viewOpen;
  }
  function choose(change: Partial<typeof view>) {
    view = { ...view, ...change };
    saveView(view);
  }
  const VIEW_LABELS = {
    group: "Group by",
    sort: "Sort by",
    since: "Last activity",
    show: "Show",
  } as const;
  const viewItems = $derived<MenuEntry[]>([
    ...(Object.keys(VIEW_LABELS) as (keyof typeof VIEW_LABELS)[])
      // Without code chats there is only one kind to show.
      .filter((key) => key !== "show" || showCode)
      .map((key): MenuEntry => {
        const current = VIEW_CHOICES[key].find(([value]) => value === view[key])?.[1];
        return {
          type: "submenu",
          label: VIEW_LABELS[key],
          value: current,
          menuLabel: VIEW_LABELS[key],
          items: VIEW_CHOICES[key].map(([value, label]) => ({
            label,
            checked: view[key] === value,
            onselect: () => choose({ [key]: value }),
          })),
        };
      }),
    { type: "separator" },
    {
      label: "Reset to defaults",
      disabled: Object.entries(DEFAULT_VIEW).every(([k, v]) => view[k as keyof typeof view] === v),
      onselect: () => choose(DEFAULT_VIEW),
    },
  ]);
  // A folder's menu, which links all its code chats to a project.
  let folderMenu = $state<{ path: string; name: string; x: number; y: number } | null>(null);
  function openFolderMenu(event: MouseEvent, path: string, name: string) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    folderMenu = {
      path,
      name,
      x: Math.max(8, box.right - 192),
      y: Math.max(8, Math.min(box.bottom + 4, window.innerHeight - 320)),
    };
  }
  async function linkFolder(path: string, to: LoadedProject) {
    try {
      await setCodeChatMark(FOLDER_MARK + path, { project: await ensureProjectId(to) });
      await refresh();
    } catch (e) {
      error = `Couldn't add the folder to ${to.name}: ${String(e)}`;
    }
  }

  const rows = $derived(
    sidebarRows(
      sections.pinned,
      sections.rest,
      showCode ? codeChats.sessions : [],
      codeChats.marks,
      projects,
      codeShown,
      // Without code chats there is nothing to choose between, so an old "code only" is ignored.
      showCode ? view : { ...view, show: "all" },
    ),
  );
  // Only when your choices are what hid them.
  const filtered = $derived(view.since !== "all" || (showCode && view.show !== "all"));
  const nothingShown = $derived(
    filtered &&
      !rows.pinned.length &&
      !rows.projects.length &&
      !rows.folders.length &&
      !rows.dates.length &&
      !rows.rest.length,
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
      {#if showCoding}
        <button type="button" class="nav-item" onclick={newCodingChat}>
          <Icon name="square-terminal" />
          New coding chat
        </button>
      {/if}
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
          {projects}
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
      <div class="chats-group">
        <button
          type="button"
          class="view-button"
          aria-label="Group and sort chats"
          title="Group and sort chats"
          aria-haspopup="menu"
          aria-expanded={viewOpen}
          bind:this={viewButton}
          onclick={openView}
        >
          <Icon name="funnel" />
        </button>
        {#if viewOpen}
          <MenuList
            label="Group and sort chats"
            at={viewAt}
            items={viewItems}
            ignore={viewButton}
            onclose={() => (viewOpen = false)}
          />
        {/if}
        <details class="group" open>
          <summary><span class="group-name">Chats</span></summary>
          {#snippet anyRow(row: SidebarRow)}
            {#if row.chat}
              {@render chatItem(row.chat)}
            {:else}
              {@render codeItem(row.code)}
            {/if}
          {/snippet}
          {#snippet codeItem(code: CodeChatSummary)}
            <CodeChatRow
              session={code}
              status={codeChats.status[code.id]}
              active={activeCode === code.id}
              {projects}
              onChanged={() => void refresh()}
              onError={(message) => (error = message)}
            />
          {/snippet}
          {#snippet moreCode()}
            {#if rows.hidden > 0}
              <button
                type="button"
                class="archived-toggle"
                onclick={() => (codeShown += CODE_PAGE)}
              >
                Show more code chats ({rows.hidden})
              </button>
            {/if}
          {/snippet}
          {#if folderMenu}
            {@const chosen = folderMenu}
            <MenuList
              label={`Actions for the ${chosen.name} folder`}
              at={chosen}
              items={projectMenu(projects, undefined, (to) => void linkFolder(chosen.path, to))}
              onclose={() => (folderMenu = null)}
            />
          {/if}
          {#if rows.pinned.length > 0}
            <details class="group" open>
              <summary><span class="group-name">Pinned</span></summary>
              <ul aria-label="Pinned chats">
                {#each rows.pinned as row (row.key)}
                  {@render anyRow(row)}
                {/each}
              </ul>
            </details>
          {/if}
          {#each rows.projects as g (g.key)}
            <details class="group" open>
              <summary>
                <span class="group-name">{g.project.name}</span>
                <a class="group-link" href={href({ name: "projects", project: g.key })}>Project</a>
              </summary>
              <ul aria-label={`Chats in ${g.project.name}`}>
                {#each g.rows as row (row.key)}
                  {@render anyRow(row)}
                {/each}
              </ul>
              {#if g.more > 0}
                <a class="more-link" href={href({ name: "projects", project: g.key })}>
                  {g.more} more on the project page
                </a>
              {/if}
            </details>
          {/each}
          <!-- Above your other chats: below them, a long list would hide these. -->
          {#if rows.folders.length > 0}
            <details class="group" open>
              <summary><span class="group-name">Code chats</span></summary>
              {#each rows.folders as folder (folder.key)}
                <div class="code-folder">
                  <button
                    type="button"
                    class="view-button folder-button"
                    aria-label={`Actions for the ${folder.name} folder`}
                    title="Add this folder to a project"
                    aria-haspopup="menu"
                    onclick={(e) => openFolderMenu(e, folder.key, folder.name)}
                  >
                    <Icon name="ellipsis" />
                  </button>
                  <details class="group" open>
                    <summary title={folder.key}>
                      <span class="group-name">{folder.name}</span>
                    </summary>
                    <ul aria-label={`Code chats in ${folder.name}`}>
                      {#each folder.rows as row (row.key)}
                        {@render anyRow(row)}
                      {/each}
                    </ul>
                  </details>
                </div>
              {/each}
              {@render moreCode()}
            </details>
          {/if}
          {#each rows.dates as g (g.name)}
            <details class="group" open>
              <summary><span class="group-name">{g.name}</span></summary>
              <ul aria-label={g.name}>
                {#each g.rows as row (row.key)}
                  {@render anyRow(row)}
                {/each}
              </ul>
            </details>
          {/each}
          {#if (rows.projects.length > 0 || rows.folders.length > 0) && rows.rest.length > 0}
            <p class="group-name rest">Other chats</p>
          {/if}
          <ul aria-label="Chat list">
            {#each rows.rest as row (row.key)}
              {@render anyRow(row)}
            {/each}
          </ul>
          {#if rows.folders.length === 0}
            {@render moreCode()}
          {/if}
          {#if nothingShown && items.length + codeChats.sessions.length > 0}
            <p class="empty">No chats match what you've chosen to show.</p>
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
  .chats-group {
    position: relative;
  }
  /* Beside the Chats heading rather than in it, so pressing it doesn't fold the list. */
  /* Shown while you point at the Chats heading, or are using it. */
  .chats-group > .view-button {
    opacity: 0;
  }
  .chats-group:has(> details > summary:hover) > .view-button,
  .chats-group > .view-button:hover,
  .chats-group > .view-button:focus-visible,
  .chats-group > .view-button[aria-expanded="true"] {
    opacity: 1;
  }
  .view-button {
    position: absolute;
    top: var(--space-1);
    right: var(--space-1);
    display: grid;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .view-button:hover,
  .view-button:focus-visible,
  .view-button[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-surface);
  }
  .code-folder {
    position: relative;
  }
  .folder-button {
    opacity: 0;
  }
  .code-folder:hover .folder-button,
  .folder-button:focus-visible {
    opacity: 1;
  }
  .more-link {
    display: block;
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    text-decoration: none;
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
