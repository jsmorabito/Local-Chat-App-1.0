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
  <label class="field">
    <span>Search engine for the address bar</span>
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
  </label>

  {#if web.pageEngine === CUSTOM}
    <label class="field">
      <span>Search address</span>
      <input
        id="browser-address"
        type="text"
        placeholder="https://example.com/search?q={'{query}'}"
        spellcheck="false"
        autocomplete="off"
        bind:value={address}
        onchange={() => void save({ pageCustomUrl: address })}
      />
    </label>
    <p class="hint">Put {"{query}"} where the words you type should go.</p>
  {/if}
  <p class="hint">
    Type something that isn't a web address in the Browser view's address bar and it searches with
    this.
  </p>
{/if}
{#if error}
  <p class="hint problem" role="alert">{error}</p>
{/if}

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    max-width: var(--size-field-max);
    margin-top: var(--space-3);
  }
  .field span {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  input {
    padding: var(--space-2) var(--space-3);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .hint {
    margin: var(--space-2) var(--space-0) var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .problem {
    color: var(--color-danger);
  }
</style>
