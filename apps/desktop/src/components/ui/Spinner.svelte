<script lang="ts">
  // Shows that something is loading. `label` is what a screen reader hears.
  let { size = "md", label = "Loading" }: { size?: "sm" | "md"; label?: string } = $props();
</script>

<span class="spinner {size}" role="status" aria-label={label}></span>

<style>
  .spinner {
    display: inline-block;
    width: var(--size-icon);
    height: var(--size-icon);
    border: var(--border-width-strong) solid var(--color-border-strong);
    border-top-color: var(--color-accent);
    border-radius: var(--radius-full);
    animation: spin var(--duration-pulse) linear infinite;
  }
  .sm {
    width: var(--space-3);
    height: var(--space-3);
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation-duration: calc(var(--duration-pulse) * 4);
    }
  }
</style>
