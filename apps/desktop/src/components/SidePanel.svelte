<script lang="ts">
  // The panel beside the chat. Its home view lists the artifacts made in the chat you are looking
  // at; each one you open gets a tab. Every page runs in a frame with no network and no access to
  // the app (see routes/Artifacts.svelte).
  import { artifactUrl, browserPaneHide } from "../lib/backend";
  import { href } from "../lib/router";
  import {
    BROWSER_KEY,
    INSPECT_KEY,
    closeBrowserTab,
    closeInspectionTab,
    closePanel,
    closeTab,
    openBrowserTab,
    openTab,
    showHome,
    sidePanel,
    tabKey,
  } from "../lib/sidePanel.svelte";
  import BehindTheScenes from "./BehindTheScenes.svelte";
  import BrowserPane from "./BrowserPane.svelte";

  interface Props {
    /** Told the width you dragged the panel's edge to, in pixels. */
    onresize?: (width: number) => void;
    /** The chat on screen, so only its artifacts are listed. */
    chatKey?: string | null;
  }
  let { onresize, chatKey = null }: Props = $props();

  /** The chat keeps at least this much, and the panel at least this much of the window. */
  const MIN_CHAT = 360;
  const MIN_PANE = 320;
  let dragging = false;

  function drag(e: PointerEvent) {
    if (!dragging) return;
    const width = window.innerWidth - e.clientX;
    onresize?.(Math.max(MIN_PANE, Math.min(width, window.innerWidth - MIN_CHAT)));
  }

  const related = $derived(
    chatKey !== null && sidePanel.relatedChat === chatKey ? sidePanel.related : [],
  );
  const active = $derived(sidePanel.tabs.find((t) => tabKey(t) === sidePanel.active));
  const home = $derived(sidePanel.active === null);
  const browserShown = $derived(sidePanel.active === BROWSER_KEY);
  const inspectShown = $derived(sidePanel.active === INSPECT_KEY);

  function closeBrowser() {
    closeBrowserTab();
    void browserPaneHide().catch(() => {});
  }
</script>

<aside class="pane" aria-label="Side panel">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="grip"
    title="Drag to resize"
    onpointerdown={(e) => {
      dragging = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onpointermove={drag}
    onpointerup={() => (dragging = false)}
    onpointercancel={() => (dragging = false)}
  ></div>
  <header>
    <div class="tabs" role="tablist" aria-label="Open pages">
      <button
        type="button"
        role="tab"
        class="tab home"
        aria-selected={home}
        aria-label="Home"
        title="Home"
        onclick={showHome}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="4" width="7" height="7" rx="1" /><rect
            x="13"
            y="4"
            width="7"
            height="7"
            rx="1"
          />
          <rect x="4" y="13" width="7" height="7" rx="1" /><rect
            x="13"
            y="13"
            width="7"
            height="7"
            rx="1"
          />
        </svg>
      </button>
      {#if sidePanel.browser}
        <span class="tab" class:selected={browserShown}>
          <button
            type="button"
            role="tab"
            class="name"
            aria-selected={browserShown}
            onclick={() => (sidePanel.active = BROWSER_KEY)}>Browser</button
          >
          <button type="button" class="x" aria-label="Close Browser" onclick={closeBrowser}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </span>
      {/if}
      {#if sidePanel.inspection}
        <span class="tab" class:selected={inspectShown}>
          <button
            type="button"
            role="tab"
            class="name"
            aria-selected={inspectShown}
            onclick={() => (sidePanel.active = INSPECT_KEY)}>Behind the scenes</button
          >
          <button
            type="button"
            class="x"
            aria-label="Close Behind the scenes"
            onclick={closeInspectionTab}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </span>
      {/if}
      {#each sidePanel.tabs as tab (tabKey(tab))}
        <span class="tab" class:selected={tabKey(tab) === sidePanel.active}>
          <button
            type="button"
            role="tab"
            class="name"
            aria-selected={tabKey(tab) === sidePanel.active}
            onclick={() => (sidePanel.active = tabKey(tab))}>{tab.title}</button
          >
          <button
            type="button"
            class="x"
            aria-label={`Close ${tab.title}`}
            onclick={() => closeTab(tabKey(tab))}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </span>
      {/each}
    </div>
    {#if active}
      <a class="full" href={href({ name: "artifacts", artifact: tabKey(active) })}>Open full size</a
      >
    {/if}
    <button type="button" class="close" aria-label="Close the side panel" onclick={closePanel}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
    </button>
  </header>

  {#if sidePanel.browser}
    <BrowserPane active={browserShown} opened={sidePanel.browserOpens} />
  {/if}

  {#if sidePanel.inspection && inspectShown}
    <BehindTheScenes
      breakdown={sidePanel.inspection.breakdown}
      problem={sidePanel.inspection.problem}
      fileText={sidePanel.inspection.fileText}
      path={sidePanel.inspection.path}
      target={sidePanel.inspection.target}
    />
  {/if}

  {#each sidePanel.tabs as tab (tabKey(tab))}
    {#key sidePanel.versions[tabKey(tab)] ?? 0}
      <iframe
        title={tab.title}
        src={artifactUrl(tab.libraryId, tab.path)}
        sandbox="allow-scripts"
        hidden={tabKey(tab) !== sidePanel.active}
      ></iframe>
    {/key}
  {/each}

  {#if home}
    <div class="home">
      <h2>Related artifacts</h2>
      {#if related.length === 0}
        <p class="empty">Pages the assistant makes in this chat show up here.</p>
      {:else}
        <ul>
          {#each related as r (tabKey(r))}
            <li>
              <button type="button" class="row" onclick={() => openTab(r)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 9v11" />
                </svg>
                <span>{r.title}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      <ul class="more">
        <li>
          <a class="row" href={href({ name: "artifacts" })}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 9v11" />
            </svg>
            <span>All artifacts</span>
          </a>
        </li>
        <li>
          <button type="button" class="row" onclick={openBrowserTab}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" /><path
                d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"
              />
            </svg>
            <span>Browser</span>
          </button>
        </li>
      </ul>
    </div>
  {/if}
</aside>

<style>
  .pane {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
    background: var(--color-surface);
    border-left: var(--border-width) solid var(--color-border);
  }
  .grip {
    position: absolute;
    inset: var(--space-0) auto var(--space-0) calc(var(--space-1) * -1);
    z-index: var(--z-raised);
    width: calc(var(--space-1) * 2);
    cursor: col-resize;
  }
  /* The same height as the chat's header, so the line under them is one line. */
  header {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: max(var(--size-titlebar), 2.5rem);
    padding: var(--space-0) var(--space-3);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .tabs {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    overflow-x: auto;
  }
  .tab {
    display: flex;
    flex: none;
    align-items: center;
    max-width: var(--size-panel-tab-max);
    color: var(--color-text-muted);
    border-radius: var(--radius-md);
  }
  .tab.selected,
  .tab.home[aria-selected="true"] {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  button {
    color: inherit;
    font: inherit;
    background: none;
    border: none;
    cursor: pointer;
  }
  .tab.home {
    padding: var(--space-1) var(--space-2);
  }
  .name {
    padding: var(--space-1) var(--space-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--font-size-sm);
  }
  .x,
  .close {
    display: grid;
    place-items: center;
    flex: none;
    width: var(--space-6);
    height: var(--space-6);
    padding: var(--space-0);
    color: var(--color-text-muted);
    border-radius: var(--radius-md);
  }
  .x:hover,
  .close:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .full {
    flex: none;
    font-size: var(--font-size-sm);
    color: var(--color-accent);
    text-decoration: none;
  }
  svg {
    width: var(--size-icon-md);
    height: var(--size-icon-md);
    fill: none;
    stroke: currentColor;
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
  }
  .x svg {
    width: var(--size-icon);
    height: var(--size-icon);
  }
  iframe {
    flex: 1;
    width: 100%;
    min-height: 0;
    border: 0;
    background: var(--color-surface);
  }
  iframe[hidden] {
    display: none;
  }
  .home {
    padding: var(--space-6) var(--space-6);
    overflow-y: auto;
  }
  h2 {
    margin: var(--space-0) var(--space-0) var(--space-2);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-normal);
    color: var(--color-text-muted);
  }
  .home ul {
    margin: var(--space-0) var(--space-0) var(--space-6);
    padding: var(--space-0);
    list-style: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    padding: var(--space-2);
    color: var(--color-text);
    text-align: left;
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  .row:hover {
    background: var(--color-bg-subtle);
  }
  .empty {
    margin: var(--space-0) var(--space-0) var(--space-6);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
</style>
