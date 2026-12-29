<script lang="ts">
  // The Project widget on Home and the Dashboard: one of your projects at a glance, with its next
  // task, what was just finished, its latest chats, and a few things to do about it.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import Menu from "./ui/Menu.svelte";
  import { getSettings, listChats, openLink, saveSettings } from "../lib/backend";
  import { toItem, type SidebarItem } from "../lib/chatList";
  import { keepShown, lastShown } from "../lib/homeCache";
  import { createChatFile } from "../lib/chats";
  import {
    loadIssueSources,
    loadProjectIssues,
    type Issue,
    type IssueLink,
  } from "../lib/projectIssues";
  import {
    addProjectTask,
    chatsOf,
    issueLinksFor,
    loadDone,
    nextIssue,
    taskTarget,
  } from "../lib/projectSummary";
  import { ensureProjectId, loadProjects, type LoadedProject } from "../lib/projects";
  import { href } from "../lib/router";
  import { loadTaskProjects, loadTaskTeams } from "../lib/taskApp";
  import type { Task } from "../lib/taskList";

  const SHOWN = 3;
  const keyOf = (p: LoadedProject) => `${p.libraryId}/${p.folder}`;

  let projects = $state<LoadedProject[]>([]);
  let chosen = $state("");
  let chats = $state<SidebarItem[]>([]);
  let links = $state<IssueLink[]>([]);
  let issues = $state<Issue[]>([]);
  let done = $state<Task[]>([]);
  let errors = $state<string[]>([]);
  let loaded = $state(false);
  /** The task apps are being asked, which is the slow part. */
  let asking = $state(false);
  let problem = $state<string | null>(null);
  let adding = $state(false);
  let draft = $state("");
  let busy = $state(false);

  const open = $derived(projects.find((p) => keyOf(p) === chosen) ?? projects[0]);
  const recent = $derived(open ? chatsOf(open, chats, projects).slice(0, SHOWN) : []);
  const next = $derived(nextIssue(issues));
  const target = $derived(taskTarget(links));
  const linked = $derived(
    !!(open?.taskAppTeam || open?.taskAppProject || open?.githubRepo || open?.linearWorkspace),
  );

  /** What Home keeps of this widget between openings. */
  interface Kept {
    projects: LoadedProject[];
    chosen: string;
    chats: SidebarItem[];
    links: IssueLink[];
    issues: Issue[];
    done: Task[];
  }
  const last = lastShown<Kept>("project");
  function restore(kept: Kept) {
    ({ projects, chosen, chats, links, issues, done } = kept);
    loaded = true;
  }
  if (last) restore(last);
  function keep() {
    keepShown("project", {
      projects,
      chosen,
      // Only the ones drawn, so a long chat list isn't stored.
      chats: recent,
      links,
      issues,
      done,
    } satisfies Record<keyof Kept, unknown>);
  }

  /** A load that finishes after a newer one started is dropped. */
  let turn = 0;

  async function load() {
    const id = ++turn;
    try {
      const [list, saved, found] = await Promise.all([
        loadProjects(),
        getSettings(),
        listChats().catch(() => ({ chats: [] })),
      ]);
      if (id !== turn) return;
      projects = list.projects.slice().sort((a, b) => a.name.localeCompare(b.name));
      const kept = saved.settings.homeProject;
      chosen = typeof kept === "string" ? kept : "";
      chats = found.chats.map(toItem).filter((c) => !c.unreadable);
      // With none readable, say why instead of that you have none.
      problem =
        list.projects.length === 0 && list.problems.length > 0
          ? `Couldn't load your projects: ${list.problems[0]}`
          : null;
    } catch (e) {
      problem = `Couldn't load your projects: ${String(e)}`;
      return;
    } finally {
      loaded = true;
    }
    await loadIssues(id);
  }

  async function loadIssues(id = ++turn) {
    const project = open;
    if (!project || !linked) {
      links = [];
      issues = [];
      done = [];
      errors = [];
      keep();
      return;
    }
    asking = true;
    try {
      const [sources, teams, taskProjects] = await Promise.all([
        loadIssueSources(),
        project.taskAppTeam ? loadTaskTeams() : { teams: [] },
        project.taskAppProject ? loadTaskProjects() : { projects: [] },
      ]);
      const found = issueLinksFor(project, {
        sources,
        teams: teams.teams,
        projects: taskProjects.projects,
      });
      if (id !== turn) return;
      links = found;
      const read = await loadProjectIssues(found);
      if (id !== turn) return;
      // With an app not answering, what was there stays beside the reason.
      if (read.errors.length === 0 || issues.length === 0) issues = read.issues;
      errors =
        found.length > 0
          ? read.errors
          : ["The linked task app can't be read. Check it's connected."];
      const finished = await loadDone(found, SHOWN);
      if (id !== turn) return;
      done = finished;
      if (read.errors.length === 0) keep();
    } finally {
      if (id === turn) asking = false;
    }
  }

  onMount(() => {
    void load();
    // Home stays loaded between openings.
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  });

  async function choose(key: string) {
    chosen = key;
    links = [];
    issues = [];
    done = [];
    errors = [];
    adding = false;
    draft = "";
    void loadIssues();
    try {
      const { settings } = await getSettings();
      await saveSettings({ ...settings, homeProject: key });
    } catch (e) {
      problem = `Couldn't remember that project: ${String(e)}`;
    }
  }

  async function newChat() {
    if (!open || busy) return;
    busy = true;
    try {
      const id = await ensureProjectId(open);
      const chat = await createChatFile(open.libraryId, {
        folder: `${open.folder}/chats`,
        project: { id, name: open.name },
      });
      location.hash = href({ name: "chat", chatId: `${chat.ref.libraryId}/${chat.ref.path}` });
      problem = null;
    } catch (e) {
      problem = `Couldn't start a chat: ${String(e)}`;
    } finally {
      busy = false;
    }
  }

  async function addTask(event: Event) {
    event.preventDefault();
    const title = draft.trim();
    if (!title || !target || busy) return;
    busy = true;
    try {
      await addProjectTask(target, title);
      draft = "";
      adding = false;
      problem = null;
      void loadIssues();
    } catch (e) {
      // The box stays, with what you typed.
      problem = `Couldn't add it: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      busy = false;
    }
  }

  /** Escape closes the new task box only: without this it also closes Home. */
  function draftKey(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    adding = false;
    draft = "";
  }

  const focusOnMount = (node: HTMLInputElement) => node.focus();
</script>

{#snippet issue(task: Task)}
  {#if task.url}
    <button type="button" class="line" onclick={() => void openLink(task.url)}>
      <span class="id text-meta">{task.identifier}</span><span class="title">{task.title}</span>
    </button>
  {:else}
    <span class="line">
      <span class="id text-meta">{task.identifier}</span><span class="title">{task.title}</span>
    </span>
  {/if}
{/snippet}

<section class="project-tile" aria-label="Project">
  <div class="bar">
    {#if open && projects.length > 1}
      <span class="switcher">
        <Menu
          label="Choose which project to show"
          placement="below-start"
          items={projects.map((p) => ({
            label: p.name,
            checked: keyOf(p) === keyOf(open),
            onselect: () => void choose(keyOf(p)),
          }))}
        >
          {#snippet trigger()}{open.name} <Icon name="chevron-down" />{/snippet}
        </Menu>
      </span>
    {:else}
      <span class="name text-label">{open?.name ?? "Project"}</span>
    {/if}
    {#if open}
      <a class="open" href={href({ name: "projects", project: keyOf(open) })}>Open</a>
    {/if}
  </div>

  <div class="body">
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    {#if loaded && !open && !problem}
      <p class="hint">
        You have no projects yet. <a href={href({ name: "projects" })}>Make one</a>.
      </p>
    {:else if open}
      {#if open.description}<p class="description">{open.description}</p>{/if}
      <div class="actions">
        <button type="button" class="action" disabled={busy} onclick={() => void newChat()}>
          <Icon name="message-square" /> New chat
        </button>
        {#if target}
          <button type="button" class="action" onclick={() => (adding = true)}>
            <Icon name="plus" /> New task
          </button>
        {/if}
      </div>
      {#if adding && target}
        <form onsubmit={addTask}>
          <input
            use:focusOnMount
            bind:value={draft}
            onkeydown={draftKey}
            type="text"
            placeholder="New task, then Enter"
            aria-label="New task"
            autocomplete="off"
            disabled={busy}
          />
        </form>
      {/if}

      {#if linked}
        {#each errors as line (line)}<p class="error">{line}</p>{/each}
        <div>
          <h3 class="text-eyebrow">
            Next task{#if issues.length > 0}<span>{issues.length} open</span>{/if}
          </h3>
          {#if next}
            {@render issue(next)}
          {:else}
            <p class="hint">{asking ? "Loading…" : "No open tasks."}</p>
          {/if}
        </div>
        {#if done.length > 0}
          <div>
            <h3 class="text-eyebrow">Recently completed</h3>
            {#each done as task (task.key)}{@render issue(task)}{/each}
          </div>
        {/if}
      {:else}
        <p class="hint">Link a team or repository on the project page to see its tasks here.</p>
      {/if}

      <div>
        <h3 class="text-eyebrow">Recent chats</h3>
        {#each recent as chat (chat.key)}
          <a class="line" href={href({ name: "chat", chatId: chat.key })}>
            <span class="title">{chat.title}</span>
          </a>
        {:else}
          <p class="hint">No chats yet.</p>
        {/each}
      </div>
    {/if}
  </div>
</section>

<style>
  .project-tile {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
    overflow: hidden;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
  }
  .bar {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
  }
  .name,
  .switcher :global(.trigger) {
    gap: var(--space-1);
    color: var(--color-text);
  }
  .switcher :global(.trigger) {
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
  }
  .open {
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-3);
    min-height: var(--space-0);
    padding: var(--space-0) var(--space-3) var(--space-3);
    overflow-y: auto;
  }
  p {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
  }
  .description,
  .hint {
    color: var(--color-text-muted);
  }
  .error {
    font-size: var(--font-size-xs);
    color: var(--color-danger);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .action {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .action:hover {
    background: var(--color-bg-subtle);
  }
  input {
    box-sizing: border-box;
    width: 100%;
    min-height: var(--size-control);
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-bg);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-md);
  }
  h3 {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    margin: var(--space-0) var(--space-0) var(--space-1);
    color: var(--color-text-muted);
  }
  .line {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    width: 100%;
    padding: var(--space-1) var(--space-0);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    text-decoration: none;
    background: none;
    border: none;
  }
  button.line,
  a.line {
    cursor: pointer;
  }
  button.line:hover .title,
  a.line:hover .title {
    text-decoration: underline;
  }
  .id {
    flex: none;
    color: var(--color-text-muted);
  }
  .title {
    min-width: var(--space-0);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
