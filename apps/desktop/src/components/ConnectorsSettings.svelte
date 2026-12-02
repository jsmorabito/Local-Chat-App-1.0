<script lang="ts">
  // Settings › Connectors. Two kinds of things you add to the assistant, side by side: the
  // connectors it can use, and the widgets that show their data.
  import McpSettings from "./McpSettings.svelte";
  import WidgetsSettings from "./WidgetsSettings.svelte";

  interface Props {
    /** Told how many connectors need you (to sign in, or because they stopped working). */
    onAttention?: (count: number) => void;
  }
  let { onAttention }: Props = $props();

  let tab = $state<"connectors" | "widgets">("connectors");
  /** A connector to find in Discover, when you came from a widget that needs it. */
  let focus = $state<string | undefined>(undefined);
</script>

<div class="kinds" role="tablist" aria-label="What to manage">
  <button
    type="button"
    role="tab"
    class:active={tab === "connectors"}
    aria-selected={tab === "connectors"}
    onclick={() => {
      focus = undefined;
      tab = "connectors";
    }}>Connectors</button
  >
  <button
    type="button"
    role="tab"
    class:active={tab === "widgets"}
    aria-selected={tab === "widgets"}
    onclick={() => (tab = "widgets")}>Widgets</button
  >
</div>

{#if tab === "connectors"}
  <McpSettings {onAttention} {focus} />
{:else}
  <WidgetsSettings
    onConnect={(connection) => {
      focus = connection;
      tab = "connectors";
    }}
  />
{/if}

<style>
  .kinds {
    display: inline-flex;
    gap: var(--space-1);
    margin-bottom: var(--space-4);
    padding: var(--space-1);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
  }
  .kinds button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .kinds button.active {
    color: var(--color-text);
    background: var(--color-surface);
    box-shadow: var(--shadow-sm);
  }
</style>
