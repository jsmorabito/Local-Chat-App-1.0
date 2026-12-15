<script lang="ts">
  // Where the floating window's Add a task saves: the checklist, or a connected task app.
  import { onMount } from "svelte";
  import { getSettings, saveTaskView } from "../lib/backend";
  import { sourcesOf } from "../lib/connectorData";
  import { LOCAL_TASKS, writers } from "../lib/taskList";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";

  let addTo = $state(LOCAL_TASKS);
  let apps = $state<string[]>([]);
  let error = $state<string | null>(null);

  onMount(() => {
    void (async () => {
      try {
        const { settings } = await getSettings();
        const saved = settings.taskAddTo;
        if (typeof saved === "string" && saved) addTo = saved;
        apps = [...new Set(writers(await sourcesOf()).map((w) => w.connection))];
      } catch {
        // Without the list of task apps, the checklist is the only choice.
      }
    })();
  });

  async function choose(value: string) {
    addTo = value;
    error = null;
    try {
      await saveTaskView({ addTo: value });
    } catch (e) {
      error = String(e);
    }
  }
</script>

<SettingsCard title="New tasks">
  <SettingRow
    id="task-add-to"
    title="Add a task saves to"
    description="The checklist is a Markdown file in your notes, and it is always shown in Tasks next to your task app's issues. Task apps that can make issues are listed once they are connected in Integrations."
  >
    <select id="task-add-to" value={addTo} onchange={(e) => choose(e.currentTarget.value)}>
      <option value={LOCAL_TASKS}>Interfacer checklist</option>
      {#each apps as name (name)}
        <option value={name}>{name}</option>
      {/each}
      {#if addTo !== LOCAL_TASKS && !apps.includes(addTo)}
        <option value={addTo}>{addTo} (not available)</option>
      {/if}
    </select>
  </SettingRow>
  {#if error}<div class="notice-row"><p class="error" role="alert">{error}</p></div>{/if}
</SettingsCard>

<style>
  .notice-row {
    padding: var(--space-3) var(--space-4);
  }
  .error {
    margin: var(--space-0);
    color: var(--color-danger);
  }
</style>
