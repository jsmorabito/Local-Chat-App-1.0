<script lang="ts">
  // The launcher's quicklinks: a keyword, a name and a search address. Changes are kept when you
  // press Save.
  import { getSettings, saveSettings, type Quicklink, type Settings } from "../lib/backend";

  let links = $state<Quicklink[]>([]);
  let status = $state<string | null>(null);
  let failed = $state(false);

  $effect(() => {
    getSettings()
      .then((r) => (links = r.settings.launcher.quicklinks.map((l) => ({ ...l }))))
      .catch((e: unknown) => report(String(e), true));
  });

  function report(message: string | null, bad = false) {
    status = message;
    failed = bad;
  }

  async function save() {
    try {
      const next = (await getSettings()).settings as Settings;
      next.launcher = { ...next.launcher, quicklinks: $state.snapshot(links) };
      await saveSettings(next);
      report("Saved.");
    } catch (e) {
      report(String(e), true);
    }
  }
</script>

<div class="quicklinks">
  <p class="about">
    Type a keyword, a space and some words to search that site. Put {"{query}"} in the address where the
    words go.
  </p>
  {#each links as link, n (n)}
    <div class="row">
      <input class="keyword" aria-label="Keyword" placeholder="Keyword" bind:value={link.keyword} />
      <input class="name" aria-label="Name" placeholder="Name" bind:value={link.name} />
      <input class="url" aria-label="Address" placeholder="Address" bind:value={link.url} />
      <button type="button" onclick={() => (links = links.filter((_, i) => i !== n))}>
        Remove
      </button>
    </div>
  {/each}
  <div class="row">
    <button type="button" onclick={() => links.push({ keyword: "", name: "", url: "" })}>
      Add quicklink
    </button>
    <button type="button" onclick={() => void save()}>Save</button>
    {#if status}
      <span class:problem={failed} role={failed ? "alert" : "status"}>{status}</span>
    {/if}
  </div>
</div>

<style>
  .quicklinks {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    font-size: var(--font-size-sm);
  }
  .about {
    margin: var(--space-0);
    color: var(--color-text-muted);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  input {
    min-width: 0;
    font: inherit;
  }
  .keyword {
    flex: 1;
  }
  .name {
    flex: 2;
  }
  .url {
    flex: 5;
  }
  .problem {
    color: var(--color-danger);
  }
</style>
