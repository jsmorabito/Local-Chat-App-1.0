<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { openLink } from "../lib/backend";
  import { sourcesOf } from "../lib/connectorData";
  import {
    changeItem,
    parseChecklist,
    readChecklist,
    updateChecklist,
    withItem,
    withoutDone,
    type Item,
  } from "../lib/checklist";
  import {
    addTask,
    completeTask,
    groupTasks,
    loadTasks,
    readers,
    writers,
    type Task,
  } from "../lib/taskList";
  import { priorityName } from "../lib/issues";

  import type { WidgetTool } from "../lib/backend";

  interface Props {
    /** Counts the window's "new task" requests; each one puts the cursor in the add box. */
    addRequest?: number;
  }
  let { addRequest = 0 }: Props = $props();
  let addBox: HTMLInputElement | undefined = $state(undefined);
  // A request made before this view was shown (it is made again each time you switch to it)
  // is not for it.
  let seenRequest = untrack(() => addRequest);
  $effect(() => {
    if (addRequest === seenRequest) return;
    seenRequest = addRequest;
    if (addBox) addBox.focus();
    else problem = "Allow adding tasks in your task app's connector.";
  });

  let tools = $state<WidgetTool[]>([]);
  let tasks = $state<Task[]>([]);
  let errors = $state<string[]>([]);
  let checklist = $state<Item[]>([]);
  let loading = $state(true);
  let problem = $state<string | null>(null);
  let draft = $state("");
  let adding = $state(false);
  let dueToday = $state(true);
  /** Tasks being ticked off, so a double click can't send it twice. */
  let finishing = $state<Set<string>>(new Set());
  let target = $state<string | undefined>(undefined);

  /** Set when every task app that was asked failed, so the checklist is shown instead. */
  let fellBack = $state(false);
  /** Counts loads; a load that finishes after a newer one started or a task was ticked is dropped. */
  let loadId = 0;
  /** With a task app to read from its issues are shown; without one, a checklist of your own. */
  const connected = $derived(readers(tools).length > 0 && !fellBack);
  const groups = $derived(groupTasks(tasks));
  const canAdd = $derived(writers(tools));
  const chosen = $derived(canAdd.find((w) => w.connection === target) ?? canAdd[0]);
  const open = $derived(checklist.filter((i) => !i.done));
  const done = $derived(checklist.filter((i) => i.done));

  async function load() {
    const id = ++loadId;
    loading = true;
    try {
      const found = await sourcesOf();
      if (id !== loadId) return;
      tools = found;
      const asked = readers(found).length;
      const loaded = asked > 0 ? await loadTasks(found) : { tasks: [], errors: [] };
      if (id !== loadId) return;
      errors = loaded.errors;
      fellBack = asked > 0 && loaded.errors.length >= asked && loaded.tasks.length === 0;
      if (asked > 0 && !fellBack) tasks = loaded.tasks;
      else {
        const text = await readChecklist();
        if (id !== loadId) return;
        checklist = parseChecklist(text);
      }
    } catch (e) {
      if (id === loadId) problem = `Couldn't load your tasks: ${String(e)}`;
    } finally {
      if (id === loadId) loading = false;
    }
  }

  /** Runs a change and shows its error, if any, in place of the usual list. */
  async function attempt(what: string, run: () => Promise<void>) {
    problem = null;
    try {
      await run();
    } catch (e) {
      problem = `${what}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  async function add(event: Event) {
    event.preventDefault();
    const title = draft.trim();
    if (!title || adding) return;
    adding = true;
    await attempt("Couldn't add it", async () => {
      if (connected && chosen) {
        await addTask(chosen.connection, title, dueToday);
        await load();
      } else if (!connected) {
        checklist = parseChecklist(await updateChecklist((t) => withItem(t, title)));
      } else {
        throw new Error("Allow adding tasks in your task app's connector.");
      }
      draft = "";
    });
    adding = false;
  }

  async function finish(task: Task) {
    if (finishing.has(task.key)) return;
    // A load that began before this is out of date once the task is done.
    loadId++;
    finishing = new Set(finishing).add(task.key);
    await attempt("Couldn't mark it done", async () => {
      await completeTask(task);
      // Gone from the list at once; the next load confirms it.
      tasks = tasks.filter((t) => t.key !== task.key);
    });
    const next = new Set(finishing);
    next.delete(task.key);
    finishing = next;
  }

  const change = (item: Item, how: "toggle" | "remove") =>
    attempt("Couldn't change the checklist", async () => {
      checklist = parseChecklist(await updateChecklist((t) => changeItem(t, item, how)));
    });

  const clearDone = () =>
    attempt("Couldn't clear the checklist", async () => {
      checklist = parseChecklist(await updateChecklist(withoutDone));
    });

  function dueText(task: Task): string {
    return task.due
      ? task.due.toLocaleDateString(undefined, { month: "short", day: "numeric" })
      : "";
  }

  onMount(() => {
    void load();
    // Coming back to the window is the moment to look again.
    const onFocus = () => {
      // Not while a change is being made: the list is about to change anyway.
      if (!adding && finishing.size === 0) void load();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  });
</script>

<div class="tasks">
  {#if !connected || chosen}
    <form class="add" onsubmit={add}>
      <input
        bind:this={addBox}
        bind:value={draft}
        type="text"
        placeholder="Add a task"
        aria-label="Add a task"
        autocomplete="off"
        disabled={adding}
      />
      {#if connected && canAdd.length > 1}
        <select bind:value={target} aria-label="Add to">
          {#each canAdd as w (w.connection)}
            <option value={w.connection}>{w.connection}</option>
          {/each}
        </select>
      {/if}
      {#if connected}
        <label class="today">
          <input type="checkbox" bind:checked={dueToday} />
          Today
        </label>
      {/if}
      <button type="submit" class="go" aria-label="Add" disabled={adding || !draft.trim()}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
      </button>
    </form>
  {/if}
  <div class="list">
    {#if connected}
      {#if loading && tasks.length === 0}
        <p class="empty">Loading…</p>
      {:else if groups.length === 0 && errors.length === 0}
        <p class="empty">Nothing open.</p>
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
    {:else}
      {#each errors as line (line)}
        <p class="error">{line} Showing your checklist instead.</p>
      {/each}
      {#if !loading && checklist.length === 0}
        <p class="empty">
          Your checklist is empty. Connect a task app in Settings › Integrations to see its issues
          here instead.
        </p>
      {/if}
      <ul>
        {#each open as item (item.line)}
          <li>
            <button
              type="button"
              class="tick"
              aria-label={`Tick off ${item.text}`}
              onclick={() => change(item, "toggle")}
            ></button>
            <span class="title plain">{item.text}</span>
            <button
              type="button"
              class="remove"
              aria-label={`Remove ${item.text}`}
              onclick={() => change(item, "remove")}>×</button
            >
          </li>
        {/each}
      </ul>
      {#if done.length > 0}
        <h3>
          Done
          <button type="button" class="clear" onclick={clearDone}>Clear</button>
        </h3>
        <ul>
          {#each done as item (item.line)}
            <li class="finished">
              <button
                type="button"
                class="tick on"
                aria-label={`Untick ${item.text}`}
                onclick={() => change(item, "toggle")}
              ></button>
              <span class="title plain">{item.text}</span>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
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
  .title.plain {
    cursor: default;
    white-space: normal;
  }
  .finished .title {
    color: var(--color-text-faint);
    text-decoration: line-through;
  }
  .tick.on {
    background: var(--color-success);
    border-color: var(--color-success);
  }
  .remove,
  .clear {
    flex: none;
    padding: var(--space-0) var(--space-1);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
    background: none;
    border: none;
    cursor: pointer;
  }
  .remove:hover,
  .clear:hover {
    color: var(--color-danger);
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
