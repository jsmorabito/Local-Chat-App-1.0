<script lang="ts">
  import { DEFAULT_PANEL_SHORTCUT } from "../lib/backend";
  import BrowserSearchSetting from "./BrowserSearchSetting.svelte";
  import NewTaskSetting from "./NewTaskSetting.svelte";
  import ShortcutSetting from "./ShortcutSetting.svelte";
</script>

<h1>Floating window</h1>
<p class="lede">
  A small window that floats above your other apps, with your chats, notes, tasks and calendar.
  Press ⌘K in it to search its actions, or to find an app.
</p>

<fieldset>
  <legend>Shortcut</legend>
  <ShortcutSetting
    setting="panelShortcut"
    id="floating-shortcut"
    label="Show or hide the floating window"
    fallback={DEFAULT_PANEL_SHORTCUT}
    named="floating window"
  />
</fieldset>

<NewTaskSetting />

<fieldset>
  <legend>Browser</legend>
  <BrowserSearchSetting />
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
</style>
