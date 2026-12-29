<script lang="ts">
  // The Tasks widget on Home and the Dashboard: the floating window's task list (TasksPad) in a
  // tile. It is part of the app, not a sandboxed widget, so it can show and change your checklist.
  import Icon from "./Icon.svelte";
  import Menu from "./ui/Menu.svelte";
  import TasksPad, { type TaskChoice } from "./TasksPad.svelte";

  let choices = $state<TaskChoice[]>([]);
  let current = $state("");
  let view = $state("");
  let addRequest = $state(0);

  const title = $derived(choices.find((c) => c.id === current)?.label ?? "Tasks");

  /** Escape in a box you're typing in is for the box: it mustn't close Home. */
  function keepEscape(e: KeyboardEvent) {
    const el = e.target as Element;
    if (e.key === "Escape" && el.matches("input, textarea")) e.preventDefault();
  }
</script>

<!-- It only listens for Escape from the boxes inside it. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="tasks-tile" role="group" aria-label="Tasks" onkeydown={keepEscape}>
  <div class="bar">
    {#if choices.length > 1}
      <span class="switcher">
        <Menu
          label="Choose which tasks to show"
          placement="below-start"
          items={choices.map((c) => ({
            label: c.label,
            checked: c.id === current,
            onselect: () => (view = c.id),
          }))}
        >
          {#snippet trigger()}{title} <Icon name="chevron-down" />{/snippet}
        </Menu>
      </span>
    {:else}
      <span class="name text-label">{title}</span>
    {/if}
    <button type="button" class="new" aria-label="New task" onclick={() => addRequest++}>
      <Icon name="plus" />
    </button>
  </div>
  <div class="pad">
    <TasksPad
      {addRequest}
      {view}
      onchoices={(found, now) => ((choices = found), (current = now))}
    />
  </div>
</div>

<style>
  .tasks-tile {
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
  .new {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--size-control);
    min-height: var(--size-control);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .new:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .pad {
    flex: 1;
    min-height: var(--space-0);
  }
  /* There is no floating window bar here for the list to start below. */
  .pad :global(.tasks) {
    padding-top: var(--space-0);
  }
</style>
