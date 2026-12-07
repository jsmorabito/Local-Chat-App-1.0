<script lang="ts">
  import { DEFAULT_LAUNCHER_SHORTCUT } from "../lib/backend";
  import ShortcutSetting from "./ShortcutSetting.svelte";
  import WebSearchSettings from "./WebSearchSettings.svelte";
</script>

<h1>Launcher</h1>
<p class="lede">
  A small search window you can open from any app. Type to find an app or search the web, then press
  Enter.
</p>

<fieldset>
  <legend>Shortcut</legend>
  <ShortcutSetting
    setting="launcherShortcut"
    id="launcher-shortcut"
    label="Show or hide the launcher"
    fallback={DEFAULT_LAUNCHER_SHORTCUT}
    named="launcher"
  />
</fieldset>

<fieldset>
  <legend>Web search</legend>
  <WebSearchSettings />
</fieldset>

<fieldset>
  <legend>Apps</legend>
  <p class="hint">
    The launcher lists apps from /Applications, /System/Applications and ~/Applications. An app you
    just installed shows up within a minute.
  </p>
</fieldset>

<style>
  .lede {
    max-width: var(--size-prose-max);
    color: var(--color-text-muted);
  }
  fieldset {
    margin: var(--space-6) var(--space-0);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  legend {
    padding: var(--space-0) var(--space-2);
    font-weight: var(--font-weight-semibold);
  }
  .hint {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
</style>
