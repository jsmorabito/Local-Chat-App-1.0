<script lang="ts">
  import { DEFAULT_LAUNCHER_SHORTCUT } from "../lib/backend";
  import FileSearchSettings from "./FileSearchSettings.svelte";
  import QuicklinkSettings from "./QuicklinkSettings.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import ShortcutSetting from "./ShortcutSetting.svelte";
  import WebSearchSettings from "./WebSearchSettings.svelte";
</script>

<h1 class="text-large-title">Launcher</h1>
<p class="lede">
  A small search window you can open from any app. Type to find an app or search the web, then press
  Enter.
</p>
<SettingsCard title="Shortcut">
  <ShortcutSetting
    setting="launcherShortcut"
    id="launcher-shortcut"
    label="Show or hide the launcher"
    fallback={DEFAULT_LAUNCHER_SHORTCUT}
    named="launcher"
  />
</SettingsCard>
<SettingsCard title="Web search">
  <WebSearchSettings />
</SettingsCard>
<SettingsCard title="Files">
  <FileSearchSettings />
</SettingsCard>
<SettingsCard title="Quicklinks">
  <QuicklinkSettings />
</SettingsCard>
<SettingsCard title="Apps">
  <SettingRow
    title="Installed apps"
    description="The launcher lists apps from /Applications, /System/Applications and ~/Applications. An app you just installed shows up within a minute."
  />
</SettingsCard>

<style>
  .lede {
    max-width: var(--size-prose-max);
    color: var(--color-text-muted);
  }
</style>
