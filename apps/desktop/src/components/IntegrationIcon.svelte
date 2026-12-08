<script module lang="ts">
  // Favicons are looked up once per run, so the tiles and pages share the answers.
  const found = new Map<string, string | null>();
</script>

<script lang="ts">
  // A small square tile with a drawn icon, for an integration on its tile and its page.
  import type { IntegrationIcon } from "../lib/integrations";

  import { serviceIcon } from "../lib/backend";

  let {
    icon,
    site,
    large = false,
    small = false,
  }: { icon: IntegrationIcon; site?: string; large?: boolean; small?: boolean } = $props();

  // Until a favicon arrives (or if there is none) the drawn icon shows.
  let favicon = $state<string | null>(null);

  $effect(() => {
    const url = site;
    favicon = null;
    if (!url) return;
    if (found.has(url)) {
      favicon = found.get(url) ?? null;
      return;
    }
    let live = true;
    void serviceIcon(url).then((data) => {
      // Only an icon that was found is kept, so a lookup that failed (offline) is tried again.
      if (data) found.set(url, data);
      if (live) favicon = data;
    });
    return () => {
      live = false;
    };
  });
</script>

<span class="tile" class:large class:small aria-hidden="true">
  {#if favicon}
    <img src={favicon} alt="" />
  {:else}
    <svg viewBox="0 0 24 24">
      {#if icon === "vault"}
        <path d="M12 3 5 8.5v7L12 21l7-5.5v-7zM5 8.5l7 4.5 7-4.5M12 13v8" />
      {:else if icon === "search"}
        <circle cx="11" cy="11" r="6" /><path d="m20 20-4.5-4.5" />
      {:else if icon === "globe"}
        <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
      {:else if icon === "plus"}
        <path d="M12 5v14M5 12h14" />
      {:else if icon === "plug"}
        <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" />
      {:else if icon === "tasks"}
        <path d="m4 7 2 2 3-3.5M4 16l2 2 3-3.5M13 8h7M13 17h7" />
      {:else}
        <rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m7 10 3 2-3 2M12 15h5" />
      {/if}
    </svg>
  {/if}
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
  /* Beside a line of text, without the tile around it. */
  .tile.small {
    width: var(--size-icon);
    height: var(--size-icon);
    background: none;
    border: none;
  }
  img {
    width: var(--size-icon-md);
    height: var(--size-icon-md);
    object-fit: contain;
  }
  .small img,
  .small svg {
    width: var(--size-icon);
    height: var(--size-icon);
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
