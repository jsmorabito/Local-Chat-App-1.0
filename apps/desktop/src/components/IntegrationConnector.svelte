<script lang="ts">
  // The body of an integration's page that is a service the assistant talks to: the Connect card
  // while it isn't connected, another account of it, other ways to reach it, and every connector
  // saved for it with its sign-in and connection problems, its tools and its ⋯ menu. For "Add
  // custom connector" it is the forms and import for your own MCP server.
  import type { McpServer } from "../lib/backend";
  import { cardState, serverFor } from "../lib/connect";
  import { catalogEntry, type CatalogEntry } from "../lib/connectorCatalog";
  import { serversOf, type Integration } from "../lib/integrations";
  import ConnectCard from "./ConnectCard.svelte";
  import ConnectorServers from "./ConnectorServers.svelte";

  interface Props {
    integration: Integration;
    /** Told the saved connectors whenever they are read or change. */
    onServers?: (servers: McpServer[]) => void;
    /** Told the connector that was just added or edited here. */
    onSaved?: (server: McpServer) => void;
  }
  let { integration: item, onServers, onSaved }: Props = $props();

  const entry = $derived(item.connector ? catalogEntry(item.connector) : undefined);
  const alternatives = $derived(
    (item.alternatives ?? []).map(catalogEntry).filter((e): e is CatalogEntry => !!e),
  );

  let saved = $state<McpServer[]>([]);
  let loaded = $state(false);
  /** Bumped when a Connect card saved something, so the list under it reads again. */
  let refreshKey = $state(0);
  /** Entries a card connected here: their cards stay, to say so, after the list shows them. */
  let connectedHere = $state<string[]>([]);

  /** A card is shown until its service is connected (and kept once you connected it from it). */
  function wantsCard(e: CatalogEntry): boolean {
    if (!loaded) return false;
    if (connectedHere.includes(e.id)) return true;
    const server = serverFor(e, saved);
    return !server || cardState(server) !== "connected";
  }
  function connectedFrom(e: CatalogEntry) {
    connectedHere = [...connectedHere, e.id];
    refreshKey += 1;
  }

  // Another account of a service that can have several (Linear in two workspaces).
  const canAddAnother = $derived(!!entry?.multiple && !entry.needs && !!serverFor(entry, saved));
  let another = $state(false);
  let anotherName = $state("");
  const anotherFullName = $derived(entry ? `${entry.name} (${anotherName.trim()})` : "");
  const anotherTaken = $derived(
    anotherName.trim() !== "" &&
      saved.some((s) => s.name.toLowerCase() === anotherFullName.toLowerCase()),
  );
  const anotherEntry = $derived(
    entry && anotherName.trim() !== "" && !anotherTaken
      ? { ...entry, instance: anotherFullName }
      : null,
  );
</script>

{#if entry && wantsCard(entry)}
  <ConnectCard
    offer={{ entry, reason: null }}
    dismissible={false}
    settings
    onConnected={() => connectedFrom(entry)}
  />
{/if}

<ConnectorServers
  adding={item.custom === "new"}
  filter={(s) => serversOf(item, [s]).length === 1}
  {refreshKey}
  {onSaved}
  onServers={(list) => {
    saved = list;
    loaded = true;
    onServers?.(list);
  }}
/>

{#if canAddAnother && entry}
  <section class="more" aria-label={`Another ${entry.name} account`}>
    {#if another}
      <label>
        <span>A name for this {entry.name} connection, such as a workspace</span>
        <input
          autocomplete="off"
          spellcheck="false"
          placeholder="e.g. Fielder"
          bind:value={anotherName}
        />
      </label>
      {#if anotherTaken}
        <p class="error" role="alert">You already have “{anotherFullName}”.</p>
      {/if}
      {#if anotherEntry}
        {#key anotherFullName}
          <ConnectCard
            offer={{ entry: anotherEntry, reason: null }}
            dismissible={false}
            settings
            onConnected={() => {
              another = false;
              anotherName = "";
              refreshKey += 1;
            }}
          />
        {/key}
      {/if}
    {:else}
      <button
        type="button"
        class="secondary"
        onclick={() => {
          another = true;
          anotherName = "";
        }}>Add another account</button
      >
    {/if}
  </section>
{/if}

{#each alternatives as alt (alt.id)}
  {#if wantsCard(alt)}
    <section class="more" aria-label={`Another way to connect: ${alt.name}`}>
      <h2>Another way to connect</h2>
      <ConnectCard
        offer={{ entry: alt, reason: null }}
        dismissible={false}
        settings
        about
        onConnected={() => connectedFrom(alt)}
      />
    </section>
  {/if}
{/each}

<style>
  .more {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin-top: var(--space-4);
  }
  .more h2 {
    margin: var(--space-0);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-muted);
  }
  .more label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-sm);
  }
  .more input {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .more .secondary {
    align-self: flex-start;
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .error {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
  }
</style>
