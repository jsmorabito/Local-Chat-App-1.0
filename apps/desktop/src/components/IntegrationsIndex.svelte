<script lang="ts">
  // The Integrations page: a search box, the ones that are on, then every one as a tile.
  import { listMcpServers, type McpServer, type Settings } from "../lib/backend";
  import { allIntegrations, needsYou, siteOf } from "../lib/integrations";
  import { href } from "../lib/router";
  import type { Integration } from "../lib/integrations";
  import IntegrationIcon from "./IntegrationIcon.svelte";
  import LinkRow from "./LinkRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";

  let { settings }: { settings: Settings | null } = $props();
  let query = $state("");
  let status = $state<"all" | "enabled" | "attention" | "off">("all");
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

  function matchesStatus(i: Integration): boolean {
    if (status === "all") return true;
    if (needsYou(i, servers)) return status === "attention";
    const on = !!settings && i.enabled(settings, servers);
    return status === (on ? "enabled" : "off");
  }

  const matching = $derived(
    allIntegrations(servers).filter(
      (i) =>
        `${i.name} ${i.summary}`.toLowerCase().includes(query.trim().toLowerCase()) &&
        matchesStatus(i),
    ),
  );
  // Waiting for you to sign in, or not working: first, so it isn't missed.
  const attention = $derived(matching.filter((i) => needsYou(i, servers)));
  const on = $derived(
    matching.filter((i) => settings && i.enabled(settings, servers) && !needsYou(i, servers)),
  );
</script>

<div class="filters">
  <input
    class="search"
    type="search"
    placeholder="Search integrations"
    aria-label="Search integrations"
    autocomplete="off"
    spellcheck="false"
    bind:value={query}
  />
  <select aria-label="Show" bind:value={status}>
    <option value="all">All</option>
    <option value="enabled">Enabled</option>
    <option value="attention">Needs attention</option>
    <option value="off">Off</option>
  </select>
</div>

{#snippet row(i: Integration)}
  <LinkRow
    href={href({ name: "settings", section: "integrations", item: i.id })}
    title={i.name}
    description={i.summary}
    status={needsYou(i, servers)
      ? { tone: "attention", text: "Needs attention" }
      : settings && i.enabled(settings, servers)
        ? { tone: "on", text: "Enabled" }
        : { tone: "off", text: "Off" }}
  >
    {#snippet icon()}
      <IntegrationIcon icon={i.icon} site={siteOf(i, servers)} />
    {/snippet}
  </LinkRow>
{/snippet}

{#if attention.length > 0}
  <SettingsCard title="Needs attention">
    {#each attention as i (i.id)}{@render row(i)}{/each}
  </SettingsCard>
{/if}
{#if on.length > 0}
  <SettingsCard title="Enabled">
    {#each on as i (i.id)}{@render row(i)}{/each}
  </SettingsCard>
{/if}
<SettingsCard title="All integrations">
  {#each matching as i (i.id)}{@render row(i)}{:else}
    <p class="none">No integrations match.</p>
  {/each}
</SettingsCard>

<style>
  .filters {
    display: flex;
    gap: var(--space-2);
    margin-bottom: var(--space-2);
  }
  .search {
    flex: 1;
    min-width: var(--space-0);
  }
  .none {
    margin: var(--space-0);
    padding: var(--space-3) var(--space-4);
    color: var(--color-text-muted);
  }
</style>
