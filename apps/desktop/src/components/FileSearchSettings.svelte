<script lang="ts">
  // Turns the launcher's file search on or off. It is off until you choose it, because reading
  // your home folder costs some memory and disk use.
  import { getSettings, saveSettings, type Settings } from "../lib/backend";
  import SettingRow from "./SettingRow.svelte";

  let on = $state(false);
  let error = $state<string | null>(null);

  $effect(() => {
    getSettings()
      .then((r) => (on = r.settings.launcher.fileSearch))
      .catch((e: unknown) => (error = String(e)));
  });

  async function change(input: HTMLInputElement) {
    try {
      const next = (await getSettings()).settings as Settings;
      next.launcher = { ...next.launcher, fileSearch: input.checked };
      on = (await saveSettings(next)).launcher.fileSearch;
      error = null;
    } catch (e) {
      error = String(e);
    }
    input.checked = on;
  }
</script>

<SettingRow
  id="launcher-files"
  title="Search files"
  description="Find files in your home folder by name. The list of names stays in memory on this computer and is read again every 10 minutes. Hidden folders are left out."
>
  <input
    id="launcher-files"
    type="checkbox"
    checked={on}
    onchange={(e) => void change(e.currentTarget)}
  />
</SettingRow>
{#if error}
  <p class="problem" role="alert">{error}</p>
{/if}

<style>
  .problem {
    margin: var(--space-0);
    padding: var(--space-3) var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
  }
</style>
