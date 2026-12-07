<script lang="ts">
  // Where the floating window's Add a task saves: the checklist, or a connected task app.
  import { onMount } from "svelte";
  import { getSettings, saveTaskView } from "../lib/backend";
  import { sourcesOf } from "../lib/connectorData";
  import { LOCAL_TASKS, writers } from "../lib/taskList";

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

<fieldset>
  <legend>New tasks</legend>
  <label class="field">
    Add a task saves to
    <select value={addTo} onchange={(e) => choose(e.currentTarget.value)}>
      <option value={LOCAL_TASKS}>Local Chat checklist</option>
      {#each apps as name (name)}
        <option value={name}>{name}</option>
      {/each}
      {#if addTo !== LOCAL_TASKS && !apps.includes(addTo)}
        <option value={addTo}>{addTo} (not available)</option>
      {/if}
    </select>
  </label>
  <p class="hint">
    The checklist is a Markdown file in your notes, and it is always shown in Tasks next to your
    task app's issues. Task apps that can make issues are listed once they are connected in
    Integrations.
  </p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</fieldset>

<style>
  .field {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .hint {
    margin: var(--space-2) var(--space-0) var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .error {
    color: var(--color-danger);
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
