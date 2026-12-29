<script lang="ts">
  import { DEFAULT_PANEL_SHORTCUT } from "../lib/backend";
  import BrowserSearchSetting from "./BrowserSearchSetting.svelte";
  import ChecklistSyncSetting from "./ChecklistSyncSetting.svelte";
  import NewTaskSetting from "./NewTaskSetting.svelte";
  import SideChatSetting from "./SideChatSetting.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import ShortcutSetting from "./ShortcutSetting.svelte";
</script>

<h1 class="text-large-title">Floating window</h1>
<p class="lede">
  A small window that floats above your other apps, with your chats, notes, tasks and calendar.
  Press ⌘K in it to search its actions, or to find an app.
</p>
<SettingsCard title="Shortcut">
  <ShortcutSetting
    setting="panelShortcut"
    id="floating-shortcut"
    label="Show or hide the floating window"
    fallback={DEFAULT_PANEL_SHORTCUT}
    named="floating window"
  />
</SettingsCard>
<NewTaskSetting />
<ChecklistSyncSetting />
<SideChatSetting />
<SettingsCard title="Browser">
  <BrowserSearchSetting />
</SettingsCard>

<style>
  .lede {
    max-width: var(--size-prose-max);
    color: var(--color-text-muted);
  }
</style>
