<script lang="ts">
  // A small square tile with a drawn icon, for an integration on its tile and its page.
  import type { IntegrationIcon } from "../lib/integrations";

  let { icon, large = false }: { icon: IntegrationIcon; large?: boolean } = $props();
</script>

<span class="tile" class:large aria-hidden="true">
  <svg viewBox="0 0 24 24">
    {#if icon === "vault"}
      <path d="M12 3 5 8.5v7L12 21l7-5.5v-7zM5 8.5l7 4.5 7-4.5M12 13v8" />
    {:else if icon === "search"}
      <circle cx="11" cy="11" r="6" /><path d="m20 20-4.5-4.5" />
    {:else if icon === "globe"}
      <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
    {:else}
      <rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m7 10 3 2-3 2M12 15h5" />
    {/if}
  </svg>
</span>

<style>
  .tile {
    flex: none;
    display: grid;
    place-items: center;
    width: var(--space-8);
    height: var(--space-8);
    color: var(--color-text);
    background: var(--color-bg-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .tile.large {
    width: var(--space-12);
    height: var(--space-12);
    border-radius: var(--radius-lg);
  }
  svg {
    width: var(--size-icon-md);
    height: var(--size-icon-md);
    fill: none;
    stroke: currentColor;
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
