<script module lang="ts">
  // Favicons are looked up once per run, so the tiles and pages share the answers.
  const found = new Map<string, string | null>();
</script>

<script lang="ts">
  // A small square tile with a drawn icon, for an integration on its tile and its page.
  import type { IntegrationIcon } from "../lib/integrations";
  import Icon from "./Icon.svelte";
  import type { IconName } from "../lib/icons";

  import { serviceIcon } from "../lib/backend";

  let {
    icon,
    site,
    large = false,
    small = false,
  }: { icon: IntegrationIcon; site?: string; large?: boolean; small?: boolean } = $props();

  /** The Lucide icon of each drawn icon; a connector of your own gets a terminal. */
  const GLYPHS: Partial<Record<IntegrationIcon, IconName>> = {
    vault: "box",
    search: "search",
    globe: "globe",
    plus: "plus",
    plug: "plug",
    tasks: "list-checks",
  };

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
    <Icon
      name={GLYPHS[icon] ?? "square-terminal"}
      size={small ? "var(--size-icon)" : "var(--size-icon-md)"}
    />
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
  .small img {
    width: var(--size-icon);
    height: var(--size-icon);
  }
</style>
