<script lang="ts">
  // Web search in the launcher: which search engine, and which browser opens the results. Each
  // change is saved at once; the page reads the settings again first, so it can't overwrite a
  // change made elsewhere on the Launcher page (the shortcut).
  import {
    getSettings,
    saveSettings,
    setWebBrowser,
    webOptions,
    type Settings,
    type WebOptions,
    type WebSettings,
  } from "../lib/backend";

  const CUSTOM = "custom";

  let web = $state<WebSettings | null>(null);
  let options = $state<WebOptions>({ engines: [], browsers: [] });
  let error = $state<string | null>(null);
  /** What is typed in the address box, saved when you leave it. */
  let address = $state("");
  /** Changes when a save is refused, so a menu goes back to the value that is stored. */
  let refused = $state(0);

  $effect(() => {
    Promise.all([getSettings(), webOptions()])
      .then(([r, o]) => {
        web = r.settings.web;
        address = r.settings.web.customUrl;
        options = o;
      })
      .catch((e: unknown) => (error = String(e)));
  });

  /** Saves a change to the web settings; the old ones stay (with the error shown) if refused. */
  async function save(change: Partial<Omit<WebSettings, "browser">>) {
    try {
      const current = (await getSettings()).settings;
      const next = $state.snapshot(current) as Settings;
      next.web = { ...next.web, ...change };
      const saved = await saveSettings(next);
      web = saved.web;
      error = null;
    } catch (e) {
      error = String(e);
      refused++;
    }
  }

  /** The browser has its own command: it names an app that gets started. */
  async function chooseBrowser(browser: string | null) {
    try {
      web = (await setWebBrowser(browser)).web;
      error = null;
    } catch (e) {
      error = String(e);
      refused++;
    }
  }

  // A browser that was chosen and has since been uninstalled is still listed, so it is visible
  // and can be replaced; searches use the system's browser meanwhile.
  const browserMissing = $derived(
    web?.browser != null && !options.browsers.some((b) => b.path === web?.browser),
  );
  const missingName = $derived(
    web?.browser
      ? (web.browser
          .split("/")
          .pop()
          ?.replace(/\.app$/, "") ?? web.browser)
      : "",
  );
</script>

{#if web}
  <label class="field">
    <span>Search engine</span>
    {#key refused}
      <select
        id="web-engine"
        value={web.engine}
        onchange={(e) => void save({ engine: e.currentTarget.value })}
      >
        {#each options.engines as engine (engine.id)}
          <option value={engine.id}>{engine.name}</option>
        {/each}
        <option value={CUSTOM}>Custom address…</option>
      </select>
    {/key}
  </label>

  {#if web.engine === CUSTOM}
    <label class="field wide">
      <span>Search address</span>
      <input
        id="web-address"
        type="text"
        placeholder="https://example.com/search?q={'{query}'}"
        spellcheck="false"
        autocomplete="off"
        bind:value={address}
        onchange={() => void save({ customUrl: address })}
      />
    </label>
    <p class="hint">Put {"{query}"} where the words you type should go.</p>
  {/if}

  <label class="field">
    <span>Open results in</span>
    {#key refused}
      <select
        id="web-browser"
        value={web.browser ?? ""}
        onchange={(e) => void chooseBrowser(e.currentTarget.value || null)}
      >
        <option value="">System default browser</option>
        {#each options.browsers as browser (browser.path)}
          <option value={browser.path}>{browser.name}</option>
        {/each}
        {#if browserMissing && web.browser}
          <option value={web.browser}>{missingName} (not found)</option>
        {/if}
      </select>
    {/key}
  </label>
  <p class="hint">
    Type in the launcher and pick the last row, “Search … for …”, to search with these.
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
  .field.wide {
    max-width: none;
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
