<script lang="ts">
  // One setting: its name and a line saying what it does on the left, the control on the right.
  // Give the control the same `id`, so the name labels it and the line describes it. A `wide`
  // row puts the control under the text, for a text box or a longer list.
  import type { Snippet } from "svelte";

  let {
    title,
    description,
    id,
    titleId,
    wide = false,
    children,
  }: {
    title: string;
    description?: string;
    /** The id of the control, when the name should label it. */
    id?: string;
    /** An id for the name itself, for a group of controls that names itself by it. */
    titleId?: string;
    wide?: boolean;
    children?: Snippet;
  } = $props();
</script>

<div class="row" class:wide>
  <div class="text">
    {#if id}
      <label for={id} id={titleId}>{title}</label>
    {:else}
      <span class="name" id={titleId}>{title}</span>
    {/if}
    {#if description}
      <p class="description" id={id ? `${id}-description` : undefined}>{description}</p>
    {/if}
  </div>
  {#if children}
    <div class="control">
      {@render children()}
    </div>
  {/if}
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-6);
    padding: var(--space-3) var(--space-4);
  }
  .row.wide {
    flex-direction: column;
    align-items: stretch;
    gap: var(--space-2);
  }
  .text {
    min-width: var(--space-0);
  }
  label,
  .name {
    display: block;
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
  }
  .description {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .control {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-3);
  }
  .row.wide .control {
    flex-direction: column;
    align-items: stretch;
  }
  /* The look of inputs and dropdowns is shared (styles/base.css); here only how wide they are. */
  .control :global(select),
  .control :global(input:not([type="checkbox"], [type="radio"])) {
    max-width: var(--size-field-max);
  }
  .control :global(textarea) {
    resize: vertical;
    line-height: var(--line-height-normal);
  }
  /* A switch sits at the right edge with no gap after it. */
  .control :global(input.switch) {
    margin-right: var(--space-0);
  }
</style>
