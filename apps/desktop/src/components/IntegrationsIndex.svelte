<script lang="ts">
  // The Integrations page: a search box, the ones that are on, then every one as a tile.
  import { listMcpServers, type McpServer, type Settings } from "../lib/backend";
  import { INTEGRATIONS, siteOf } from "../lib/integrations";
  import { href } from "../lib/router";
  import IntegrationIcon from "./IntegrationIcon.svelte";

  let { settings }: { settings: Settings | null } = $props();
  let query = $state("");
  // Connected services are known from the saved connectors, not from settings.
  let servers = $state<McpServer[]>([]);
  $effect(() => {
    let live = true;
    void listMcpServers()
      .then((found) => {
        if (live) servers = found;
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  });

  const matching = $derived(
    INTEGRATIONS.filter((i) =>
      `${i.name} ${i.summary}`.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  const on = $derived(matching.filter((i) => settings && i.enabled(settings, servers)));
</script>

<input
  class="search"
  type="search"
  placeholder="Search integrations"
  aria-label="Search integrations"
  autocomplete="off"
  spellcheck="false"
  bind:value={query}
/>

{#snippet tile(i: (typeof INTEGRATIONS)[number])}
  <a class="card" href={href({ name: "settings", section: "integrations", item: i.id })}>
    <span class="top">
      <IntegrationIcon icon={i.icon} site={siteOf(i, servers)} />
      <span class="name">
        <span class="title">{i.name}</span>
        {#if settings && i.enabled(settings, servers)}<span class="state">Enabled</span>{/if}
      </span>
    </span>
    <span class="summary">{i.summary}</span>
  </a>
{/snippet}

{#if on.length > 0}
  <h2>Enabled</h2>
  <div class="grid">
    {#each on as i (i.id)}{@render tile(i)}{/each}
  </div>
{/if}
<h2>All integrations</h2>
<div class="grid">
  {#each matching as i (i.id)}{@render tile(i)}{:else}
    <p class="none">No integrations match.</p>
  {/each}
</div>

<style>
  .search {
    width: 100%;
    margin-bottom: var(--space-4);
    padding: var(--space-3) var(--space-4);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  h2 {
    margin: var(--space-6) var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-muted);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    color: inherit;
    text-decoration: none;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-sm);
  }
  .card:hover {
    border-color: var(--color-border-strong);
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .name {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .title {
    font-weight: var(--font-weight-medium);
  }
  .state {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .summary {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .none {
    color: var(--color-text-muted);
  }
</style>
