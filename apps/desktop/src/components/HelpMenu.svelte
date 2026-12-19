<script lang="ts">
  import pkg from "../../package.json";
  import { DEFAULT_SETTINGS, getSettings, quickShow, type VoiceSettings } from "../lib/backend";
  import { href } from "../lib/router";
  import { HELP_ICON_CHANGED, loadHelpOrb, saveHelpOrb } from "../lib/helpIcon";
  import { isShortcut, modKey, shortcutGroups } from "../lib/shortcuts";
  import MenuList from "./ui/MenuList.svelte";
  import ChangelogDialog from "./ChangelogDialog.svelte";
  import GlassOrb from "./GlassOrb.svelte";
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

  /** The glass orb in place of the solid (Settings › General). Starts from the last choice so
   *  the first paint is right, then follows the settings file. */
  let orb = $state(loadHelpOrb());
  $effect(() => {
    let gone = false;
    const refresh = () => {
      getSettings()
        .then(({ settings }) => {
          if (gone) return;
          orb = settings.helpOrb === true;
          saveHelpOrb(orb);
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener(HELP_ICON_CHANGED, refresh);
    return () => {
      gone = true;
      window.removeEventListener(HELP_ICON_CHANGED, refresh);
    };
  });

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

  function openDocs() {
    open = false;
    location.hash = href({ name: "docs" });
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
    }
  }
</script>

{#snippet version()}
  <p class="version">Interfacer {pkg.version}</p>
{/snippet}

<svelte:window {onkeydown} />

<div class="help" bind:this={wrap}>
  <button
    type="button"
    class="trigger"
    class:current
    class:rainbow={rainbow && !orb}
    class:orb
    aria-label="Help and settings"
    title="Help and settings"
    aria-haspopup="menu"
    aria-expanded={open}
    bind:this={button}
    onclick={() => (open = !open)}
    onpointerenter={() => (hovered = true)}
    onpointerleave={() => (hovered = false)}
  >
    {#if orb}
      <GlassOrb lit={active} />
    {:else}
      <!-- A Platonic solid, picked once per launch; it turns while you point at it or the menu
           is open. -->
      <SpinningSolid size={20} spinning={active} {rainbow} />
    {/if}
  </button>
  {#if open}
    <MenuList
      label="Help and settings"
      placement="above-start"
      ignore={wrap}
      items={[
        { label: "Open floating window", onselect: openFloating },
        { label: "Settings", hint: `${modKey()} ,`, onselect: openSettings },
        {
          label: "Keyboard shortcuts",
          hint: `${modKey()} /`,
          onselect: () => void openShortcuts(),
        },
        { label: "Docs", onselect: openDocs },
        { label: "Changelog", onselect: () => (showChangelog = true) },
        { label: "Check for updates…", onselect: () => (showUpdate = true) },
        { type: "custom", content: version },
      ]}
      onclose={(refocus) => {
        open = false;
        if (refocus) button?.focus();
      }}
    />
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
    opacity: var(--opacity-dim);
    cursor: pointer;
    transition: opacity var(--duration-slide);
  }
  /* On the settings page it stays a little brighter, to show where you are. */
  .trigger.current {
    background: var(--color-surface);
    opacity: var(--opacity-strong);
  }
  /* The orb is the whole icon, so it needs no frame or fade of its own. */
  .trigger.orb {
    border-color: transparent;
    opacity: 1;
  }
  .trigger.orb.current {
    border-color: var(--color-border);
  }
  .trigger:hover,
  .trigger:focus-visible,
  .trigger[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-surface);
    opacity: 1;
  }
  .version {
    margin: var(--space-1) var(--space-0) var(--space-0);
    padding: var(--space-2) var(--space-3) var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
    border-top: var(--border-width) solid var(--color-border);
  }
</style>
