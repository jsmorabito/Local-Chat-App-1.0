<script lang="ts">
  // A group of settings: an optional title and one-line summary above a card of rows
  // (see SettingRow). The group is named for screen readers by its title.
  import type { Snippet } from "svelte";

  let {
    title,
    description,
    add,
    children,
  }: {
    title?: string;
    description?: string;
    /** A quiet "+" at the right of the title, for adding an item to this card's list. */
    add?: { label: string; onclick: () => void; disabled?: boolean };
    children: Snippet;
  } = $props();

  const id = `card-${crypto.randomUUID()}`;
</script>

<section class="group" role="group" aria-labelledby={title ? id : undefined}>
  {#if title}
    <div class="head">
      <h2 {id}>{title}</h2>
      {#if add}
        <button
          type="button"
          class="add"
          aria-label={add.label}
          title={add.label}
          disabled={add.disabled}
          onclick={add.onclick}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      {/if}
    </div>
  {/if}
  {#if description}
    <p class="summary">{description}</p>
  {/if}
  <div class="card">
    {@render children()}
  </div>
</section>

<style>
  .group {
    margin: var(--space-6) var(--space-0);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .add {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--size-control);
    height: var(--size-control);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .add:hover:not(:disabled) {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .add:disabled {
    opacity: var(--opacity-disabled);
    cursor: default;
  }
  .add svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
  }
  h2 {
    margin: var(--space-0) var(--space-0) var(--space-1);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
  }
  .summary {
    margin: var(--space-0) var(--space-0) var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .card {
    margin-top: var(--space-2);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  /* Rows are separated by a thin line; the first has none. */
  .card > :global(* + *) {
    border-top: var(--border-width) solid var(--color-border);
  }
</style>
