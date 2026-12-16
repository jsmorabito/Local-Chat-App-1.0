<script lang="ts">
  // A message in the page: something went wrong (danger), needs care (warning), worked (success) or
  // is worth knowing (info). Danger is announced at once; the rest politely.
  import type { Snippet } from "svelte";

  let {
    tone = "info",
    children,
    actions,
  }: {
    tone?: "info" | "success" | "warning" | "danger";
    children: Snippet;
    /** What you can do about it, shown after the message (a retry button, a link). */
    actions?: Snippet;
  } = $props();
</script>

<p class="notice {tone}" class:with-actions={actions} role={tone === "danger" ? "alert" : "status"}>
  {#if actions}
    <span class="message">{@render children()}</span>
    <span class="actions">{@render actions()}</span>
  {:else}
    {@render children()}
  {/if}
</p>

<style>
  .notice {
    margin: var(--space-2) var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
  }
  .with-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-3);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .success {
    color: var(--color-success);
    background: var(--color-success-subtle);
  }
  .warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
  .danger {
    color: var(--color-danger);
    background: var(--color-danger-subtle);
  }
</style>
