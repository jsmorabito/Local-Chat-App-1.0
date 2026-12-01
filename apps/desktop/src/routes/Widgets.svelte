<script lang="ts">
  // Widgets (docs/decisions.md D18): small pages you or someone else wrote, shown in a sandbox.
  // They live in the app's config folder under widgets/<id>/ and read data only through the
  // MCP tools you allow them.
  import WidgetHost from "../components/WidgetHost.svelte";
  import { listWidgets, type WidgetInfo } from "../lib/backend";

  let widgets = $state<WidgetInfo[]>([]);
  let problems = $state<string[]>([]);
  let loaded = $state(false);
  let error = $state<string | null>(null);

  async function reload() {
    try {
      const list = await listWidgets();
      widgets = list.widgets;
      problems = list.problems;
      error = null;
    } catch (e) {
      error = `Couldn't load widgets: ${String(e)}`;
    } finally {
      loaded = true;
    }
  }
  $effect(() => {
    void reload();
  });
</script>

<main class="widgets">
  <h1>Widgets</h1>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#each problems as problem (problem)}
    <p class="problem" role="status">{problem}</p>
  {/each}
  {#each widgets as widget (widget.id)}
    <WidgetHost {widget} onChange={() => void reload()} />
  {/each}
  {#if loaded && widgets.length === 0 && !error}
    <p class="empty">
      No widgets yet. A widget is a folder in the app's config folder under <code>widgets/</code>
      with a <code>widget.json</code> and a web page. <code>examples/widgets/</code> in the repository
      has one to copy.
    </p>
  {/if}
</main>

<style>
  .widgets {
    display: flex;
    flex-direction: column;
    flex: 1;
    gap: var(--space-4);
    min-width: var(--space-0);
    padding: var(--space-8);
    overflow-y: auto;
  }
  h1 {
    margin: 0;
    font-size: var(--font-size-xl);
  }
  .empty,
  .problem {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  .error {
    margin: 0;
    color: var(--color-danger);
  }
</style>
