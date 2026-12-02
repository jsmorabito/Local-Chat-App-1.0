<script lang="ts">
  import { onMount } from "svelte";
  import { openLink } from "../lib/backend";
  import { missingSources, sourcesOf, type Sources } from "../lib/connectorData";
  import {
    TASKS_WIDGET,
    addTask,
    completeTask,
    groupTasks,
    loadTasks,
    writers,
    type Task,
  } from "../lib/taskList";
  import { priorityName } from "../lib/issues";

  let sources = $state<Sources | undefined>(undefined);
  let tasks = $state<Task[]>([]);
  let errors = $state<string[]>([]);
  let loading = $state(true);
  let problem = $state<string | null>(null);
  let draft = $state("");
  let adding = $state(false);
  let dueToday = $state(true);
  /** Tasks being ticked off, so a double click can't send it twice. */
  let finishing = $state<Set<string>>(new Set());
  let target = $state<string | undefined>(undefined);

  const groups = $derived(groupTasks(tasks));
  const missing = $derived(sources ? missingSources(TASKS_WIDGET, sources) : null);
  const canAdd = $derived(sources ? writers(sources.tools) : []);
  const chosen = $derived(canAdd.find((w) => w.connection === target) ?? canAdd[0]);

  async function load() {
    loading = true;
    try {
      sources = await sourcesOf(TASKS_WIDGET);
      if (missingSources(TASKS_WIDGET, sources)) {
        tasks = [];
        return;
      }
      const loaded = await loadTasks(sources.tools);
      tasks = loaded.tasks;
      errors = loaded.errors;
    } catch (e) {
      problem = `Couldn't load your tasks: ${String(e)}`;
    } finally {
      loading = false;
    }
  }

  async function add(event: Event) {
    event.preventDefault();
    const title = draft.trim();
    if (!title || adding || !chosen) return;
    adding = true;
    problem = null;
    try {
      await addTask(chosen.connection, title, dueToday);
      draft = "";
      await load();
    } catch (e) {
      problem = `Couldn't add it: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      adding = false;
    }
  }

  async function finish(task: Task) {
    if (finishing.has(task.key)) return;
    finishing = new Set(finishing).add(task.key);
    problem = null;
    try {
      await completeTask(task);
      // Gone from the list at once; the next load confirms it.
      tasks = tasks.filter((t) => t.key !== task.key);
    } catch (e) {
      problem = `Couldn't mark it done: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      const next = new Set(finishing);
      next.delete(task.key);
      finishing = next;
    }
  }

  function dueText(task: Task): string {
    return task.due
      ? task.due.toLocaleDateString(undefined, { month: "short", day: "numeric" })
      : "";
  }

  onMount(() => {
    void load();
    // Coming back to the window is the moment to look again.
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  });
</script>

<div class="tasks">
  {#if chosen}
    <form class="add" onsubmit={add}>
      <input
        bind:value={draft}
        type="text"
        placeholder="Add a task"
        aria-label="Add a task"
        autocomplete="off"
        disabled={adding}
      />
      {#if canAdd.length > 1}
        <select bind:value={target} aria-label="Add to">
          {#each canAdd as w (w.connection)}
            <option value={w.connection}>{w.connection}</option>
          {/each}
        </select>
      {/if}
      <label class="today">
        <input type="checkbox" bind:checked={dueToday} />
        Today
      </label>
      <button type="submit" class="go" aria-label="Add" disabled={adding || !draft.trim()}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
      </button>
    </form>
  {/if}
  <div class="list">
    {#if missing}
      <p class="empty">{missing}</p>
    {:else if loading && tasks.length === 0}
      <p class="empty">Loading…</p>
    {:else if groups.length === 0 && errors.length === 0}
      <p class="empty">Nothing open. Add a task above.</p>
    {/if}
    {#each groups as group (group.name)}
      <section>
        <h3 class:overdue={group.name === "Overdue"}>{group.name}</h3>
        <ul>
          {#each group.tasks as task (task.key)}
            <li>
              <button
                type="button"
                class="tick"
                aria-label={`Mark ${task.identifier} done`}
                disabled={finishing.has(task.key)}
                onclick={() => finish(task)}
              ></button>
              <button
                type="button"
                class="title"
                title={task.url ? "Open in your task app" : task.title}
                disabled={!task.url}
                onclick={() => openLink(task.url)}
              >
                {task.title}
              </button>
              {#if task.priority > 0 && task.priority < 3}
                <span class="priority">{priorityName(task.priority)}</span>
              {/if}
              <span class="id">{task.identifier}</span>
              {#if group.name !== "Today" && task.due}
                <span class="due" class:overdue={group.name === "Overdue"}>{dueText(task)}</span>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/each}
    {#each errors as line (line)}
      <p class="error">{line}</p>
    {/each}
  </div>
  {#if problem}
    <p class="error" role="alert">{problem}</p>
  {/if}
</div>

<style>
  /* The floating header sits over the top of the page, so the content starts below it. */
  .tasks {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
    padding-top: var(--size-quick-bar);
  }
  .add {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-0) var(--space-4) var(--space-2);
  }
  .add input[type="text"] {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .add select {
    max-width: var(--size-switch-max);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    background: none;
    border: none;
  }
  .today {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .go {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    padding: var(--space-0);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .go:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .go svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .list {
    flex: 1;
    min-height: var(--space-0);
    padding: var(--space-0) var(--space-4) var(--space-4);
    overflow-y: auto;
  }
  h3 {
    margin: var(--space-3) var(--space-0) var(--space-1);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-muted);
    text-transform: uppercase;
  }
  h3.overdue {
    color: var(--color-danger);
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-0);
    font-size: var(--font-size-sm);
  }
  .tick {
    flex: none;
    width: var(--size-icon);
    height: var(--size-icon);
    padding: var(--space-0);
    background: none;
    border: var(--border-width) solid var(--color-text-faint);
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .tick:hover:not(:disabled) {
    background: var(--color-success-subtle);
    border-color: var(--color-success);
  }
  .tick:disabled {
    opacity: 0.4;
  }
  .title {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-0);
    overflow: hidden;
    font: inherit;
    color: var(--color-text);
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    background: none;
    border: none;
    cursor: pointer;
  }
  .title:disabled {
    cursor: default;
  }
  .title:hover:not(:disabled) {
    text-decoration: underline;
  }
  .id,
  .due,
  .priority {
    flex: none;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .priority {
    color: var(--color-warning);
  }
  .due.overdue {
    color: var(--color-danger);
  }
  .empty {
    margin: var(--space-4) var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-align: center;
  }
  .error {
    margin: var(--space-2) var(--space-4);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
  }
</style>
