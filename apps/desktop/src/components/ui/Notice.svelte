<script lang="ts">
  // A message in the page: something went wrong (danger), needs care (warning), worked (success) or
  // is worth knowing (info). Danger is announced at once; the rest politely.
  import type { Snippet } from "svelte";

  let {
    tone = "info",
    children,
  }: {
    tone?: "info" | "success" | "warning" | "danger";
    children: Snippet;
  } = $props();
</script>

<p class="notice {tone}" role={tone === "danger" ? "alert" : "status"}>{@render children()}</p>

<style>
  .notice {
    margin: var(--space-2) var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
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
