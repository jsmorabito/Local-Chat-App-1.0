<script lang="ts">
  // The floating browser's address bar searches for what isn't an address. This chooses the
  // engine: the launcher's, or one of its own. Each change is saved at once; the page reads the
  // settings again first, so it can't overwrite a change made elsewhere.
  import {
    getSettings,
    saveSettings,
    webOptions,
    type Settings,
    type WebOptions,
    type WebSettings,
  } from "../lib/backend";

  import SettingRow from "./SettingRow.svelte";

  const CUSTOM = "custom";
  /** The choice that follows the launcher's engine. */
  const SAME = "";

  let web = $state<WebSettings | null>(null);
  let options = $state<WebOptions>({ engines: [], browsers: [] });
  let error = $state<string | null>(null);
  /** What is typed in the address box, saved when you leave it. */
  let address = $state("");
  /** Changes when a save is refused, so the menu goes back to the value that is stored. */
  let refused = $state(0);

  $effect(() => {
    Promise.all([getSettings(), webOptions()])
      .then(([r, o]) => {
        web = r.settings.web;
        address = r.settings.web.pageCustomUrl;
        options = o;
      })
      .catch((e: unknown) => (error = String(e)));
  });

  const launcherEngine = $derived(
    options.engines.find((e) => e.id === web?.engine)?.name ?? "custom address",
  );

  async function save(change: Partial<Pick<WebSettings, "pageEngine" | "pageCustomUrl">>) {
    try {
      const current = (await getSettings()).settings;
      const next = $state.snapshot(current) as Settings;
      next.web = { ...next.web, ...change };
      web = (await saveSettings(next)).web;
      error = null;
    } catch (e) {
      error = String(e);
      refused++;
    }
  }
</script>

{#if web}
  <SettingRow
    id="browser-engine"
    title="Search engine for the address bar"
    description="Type something that isn't a web address in the Browser view's address bar and it searches with this."
  >
    {#key refused}
      <select
        id="browser-engine"
        value={web.pageEngine}
        onchange={(e) => void save({ pageEngine: e.currentTarget.value })}
      >
        <option value={SAME}>Same as the launcher ({launcherEngine})</option>
        {#each options.engines as engine (engine.id)}
          <option value={engine.id}>{engine.name}</option>
        {/each}
        <option value={CUSTOM}>Custom address…</option>
      </select>
    {/key}
  </SettingRow>
  {#if web.pageEngine === CUSTOM}
    <SettingRow
      wide
      id="browser-address"
      title="Search address"
      description={"Put {query} where the words you type should go."}
    >
      <input
        id="browser-address"
        type="text"
        placeholder="https://example.com/search?q={'{query}'}"
        spellcheck="false"
        autocomplete="off"
        bind:value={address}
        onchange={() => void save({ pageCustomUrl: address })}
      />
    </SettingRow>
  {/if}
{/if}
{#if error}
  <div class="notice-row"><p class="problem" role="alert">{error}</p></div>
{/if}

<style>
  .notice-row {
    padding: var(--space-3) var(--space-4);
  }
  .problem {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
  }
</style>
