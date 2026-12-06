<script lang="ts">
  import pkg from "../../package.json";
  import { DEFAULT_SETTINGS, getSettings, quickShow, type VoiceSettings } from "../lib/backend";
  import { href } from "../lib/router";
  import { isShortcut, modKey, shortcutGroups } from "../lib/shortcuts";
  import ChangelogDialog from "./ChangelogDialog.svelte";
  import ShortcutsDialog from "./ShortcutsDialog.svelte";
  import SpinningSolid from "./SpinningSolid.svelte";
  import UpdateDialog from "./UpdateDialog.svelte";

  let {
    current = false,
    rainbowChance = 1 / 8,
  }: {
    /** The settings page is showing. */
    current?: boolean;
    /** How often the icon turns rainbow when it lights up (an easter egg); set in tests. */
    rainbowChance?: number;
  } = $props();

  let open = $state(false);
  let hovered = $state(false);
  let showShortcuts = $state(false);
  let showChangelog = $state(false);
  let showUpdate = $state(false);
  let voice = $state<VoiceSettings>(DEFAULT_SETTINGS.voice);
  let wrap: HTMLDivElement | undefined = $state();
  let button: HTMLButtonElement | undefined = $state();

  /** Pointed at or open: the icon lights up and turns. */
  const active = $derived(hovered || open);
  /** Now and then, lighting up comes with a moving rainbow, until it goes dark again. */
  let rainbow = $state(false);
  let wasActive = false;
  $effect(() => {
    const now = active;
    if (now && !wasActive) rainbow = Math.random() < rainbowChance;
    if (!now) rainbow = false;
    wasActive = now;
  });

  async function openShortcuts() {
    open = false;
    // Dictation's keys depend on its settings, so read them fresh each time.
    try {
      voice = (await getSettings()).settings.voice;
    } catch {
      // The list still shows everything that doesn't depend on them.
    }
    showShortcuts = true;
  }

  /** The floating window, on top of everything, as its shortcut does. */
  function openFloating() {
    open = false;
    void quickShow().catch(() => {});
  }

  function openSettings() {
    open = false;
    location.hash = href({ name: "settings" });
  }

  function onkeydown(e: KeyboardEvent) {
    if (isShortcut(e, ",")) {
      e.preventDefault();
      openSettings();
    } else if (isShortcut(e, "/")) {
      e.preventDefault();
      void openShortcuts();
    } else if (open && e.key === "Escape") {
      open = false;
      button?.focus();
    }
  }
</script>

<!-- Closes on any press outside the menu (caught before anything else can stop it) and when
     the window loses focus. -->
<svelte:window
  {onkeydown}
  onpointerdowncapture={(e) => {
    if (open && wrap && !wrap.contains(e.target as Node)) open = false;
  }}
  onblur={() => (open = false)}
/>

<div class="help" bind:this={wrap}>
  <button
    type="button"
    class="trigger"
    class:current
    class:rainbow
    aria-label="Help and settings"
    title="Help and settings"
    aria-haspopup="menu"
    aria-expanded={open}
    bind:this={button}
    onclick={() => (open = !open)}
    onpointerenter={() => (hovered = true)}
    onpointerleave={() => (hovered = false)}
  >
    <!-- A Platonic solid, picked once per launch; it turns while you point at it or the menu
         is open. -->
    <SpinningSolid size={20} spinning={active} {rainbow} />
  </button>
  {#if open}
    <div class="menu" role="menu">
      <button type="button" role="menuitem" onclick={openFloating}>
        <span>Open floating window</span>
      </button>
      <button type="button" role="menuitem" onclick={openSettings}>
        <span>Settings</span><kbd>{modKey()} ,</kbd>
      </button>
      <button type="button" role="menuitem" onclick={() => void openShortcuts()}>
        <span>Keyboard shortcuts</span><kbd>{modKey()} /</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        onclick={() => {
          open = false;
          showChangelog = true;
        }}
      >
        <span>Changelog</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onclick={() => {
          open = false;
          showUpdate = true;
        }}
      >
        <span>Check for updates…</span>
      </button>
      <p class="version">Local Chat {pkg.version}</p>
    </div>
  {/if}
</div>

{#if showChangelog}
  <ChangelogDialog onClose={() => (showChangelog = false)} />
{/if}
{#if showUpdate}
  <UpdateDialog onClose={() => (showUpdate = false)} />
{/if}
{#if showShortcuts}
  <ShortcutsDialog groups={shortcutGroups(voice)} onClose={() => (showShortcuts = false)} />
{/if}

<style>
  .help {
    position: relative;
  }
  /* A small square like Linear's, with the solid in it. */
  .trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--size-control);
    height: var(--size-control);
    padding: var(--space-0);
    /* Neutral in both themes, and faded until you point at it or open the menu. */
    --solid-color: currentColor;
    color: var(--color-text-muted);
    background: transparent;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    opacity: 0.5;
    cursor: pointer;
    transition: opacity var(--duration-slide);
  }
  /* On the settings page it stays a little brighter, to show where you are. */
  .trigger.current {
    background: var(--color-surface);
    opacity: 0.8;
  }
  .trigger:hover,
  .trigger:focus-visible,
  .trigger[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-surface);
    opacity: 1;
  }
  /* Opens upward from the corner. */
  .menu {
    position: absolute;
    bottom: calc(100% + var(--space-2));
    left: var(--space-0);
    z-index: var(--z-menu);
    min-width: var(--size-menu-min);
    padding: var(--space-1);
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  .menu [role="menuitem"] {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-6);
    width: 100%;
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    text-decoration: none;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .menu [role="menuitem"]:hover,
  .menu [role="menuitem"]:focus-visible {
    background: var(--color-bg-subtle);
  }
  kbd {
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .version {
    margin: var(--space-1) var(--space-0) var(--space-0);
    padding: var(--space-2) var(--space-3) var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
    border-top: var(--border-width) solid var(--color-border);
  }
</style>
