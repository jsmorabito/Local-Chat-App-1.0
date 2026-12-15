<script lang="ts">
  // What a list says when it has nothing yet: a title, a line on what it is for, and the action
  // that fills it.
  import type { Snippet } from "svelte";

  let {
    title,
    children,
    action,
  }: {
    title: string;
    children?: Snippet;
    action?: Snippet;
  } = $props();
</script>

<div class="empty">
  <p class="title">{title}</p>
  {#if children}<p class="body">{@render children()}</p>{/if}
  {#if action}<div class="action">{@render action()}</div>{/if}
</div>

<style>
  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
    padding: var(--space-4);
  }
  p {
    margin: var(--space-0);
  }
  .title {
    font-weight: var(--font-weight-medium);
  }
  .body {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .action {
    margin-top: var(--space-2);
  }
</style>
