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

  import SettingRow from "./SettingRow.svelte";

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
  <SettingRow
    id="web-engine"
    title="Search engine"
    description="Type in the launcher and pick the last row, “Search … for …”, to search with these."
  >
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
  </SettingRow>
  {#if web.engine === CUSTOM}
    <SettingRow
      wide
      id="web-address"
      title="Search address"
      description={"Put {query} where the words you type should go."}
    >
      <input
        id="web-address"
        type="text"
        placeholder="https://example.com/search?q={'{query}'}"
        spellcheck="false"
        autocomplete="off"
        bind:value={address}
        onchange={() => void save({ customUrl: address })}
      />
    </SettingRow>
  {/if}
  <SettingRow id="web-browser" title="Open results in">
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
  </SettingRow>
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
