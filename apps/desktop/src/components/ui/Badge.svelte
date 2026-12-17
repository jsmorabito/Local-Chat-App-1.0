<script lang="ts">
  // A short label that says what state something is in: "Default", "Needs attention", "Beta".
  import type { Snippet } from "svelte";

  let {
    tone = "neutral",
    children,
  }: {
    tone?: "neutral" | "accent" | "success" | "warning" | "danger";
    children: Snippet;
  } = $props();
</script>

<span class="badge {tone}">{@render children()}</span>

<style>
  .badge {
    display: inline-block;
    padding: var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    line-height: var(--line-height-normal);
    color: var(--color-text-muted);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-full);
  }
  .accent {
    color: var(--color-accent);
    background: var(--color-accent-subtle);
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
