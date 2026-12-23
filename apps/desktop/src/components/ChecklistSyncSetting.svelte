<script lang="ts">
  // Whether the Tasks checklist (Notes/Checklist.md) is kept in step with Task App's.
  import { onMount } from "svelte";
  import { getSettings, saveTaskView } from "../lib/backend";
  import { sourcesOf } from "../lib/connectorData";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import Switch from "./ui/Switch.svelte";

  let on = $state(false);
  let available = $state(false);
  let error = $state<string | null>(null);

  onMount(() => {
    void (async () => {
      try {
        on = (await getSettings()).settings.taskChecklistSync === true;
        available = (await sourcesOf()).some((t) => t.tool === "list_checklist");
      } catch {
        // Without the list of connectors, the switch says to connect Task App.
      }
    })();
  });

  async function choose(value: boolean) {
    error = null;
    try {
      await saveTaskView({ checklistSync: value });
    } catch (e) {
      on = !value;
      error = String(e);
    }
  }
</script>

<SettingsCard title="Checklist">
  <SettingRow
    id="checklist-sync"
    title="Sync checklist with Task App"
    description={available
      ? "Items you add, tick, reword or delete in Task App or here change in both, and are written to Notes/Checklist.md. Deleting is permanent, Clear included. Due days and details stay in the file."
      : "Connect Task App in Integrations to use this. If it's already connected, update it. You may need to reconnect it before the new tools show up."}
  >
    <!-- Can always be turned off, connected or not. -->
    <Switch id="checklist-sync" bind:checked={on} disabled={!available && !on} onchange={choose} />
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
