<script lang="ts">
  // The checklist behind a provider's "Selected tools": the tools the app has now, by the app they
  // come from, with a search box and a running estimate of what the chosen ones cost per message.
  import type { ToolInfo } from "../lib/backend";
  import { estimateToolTokens, groupLabel, groupTools } from "../lib/toolPolicy";

  interface Props {
    /** The tools the app has now; null while they are being looked up. */
    available: ToolInfo[] | null;
    /** The names chosen. */
    allowed: string[];
  }
  let { available, allowed = $bindable() }: Props = $props();

  let query = $state("");

  /** What the search leaves showing. */
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const all = available ?? [];
    return q ? all.filter((t) => `${t.name} ${t.description}`.toLowerCase().includes(q)) : all;
  });
  const groups = $derived(groupTools(shown));
  const chosen = $derived((available ?? []).filter((t) => allowed.includes(t.name)));
  const tokens = $derived(estimateToolTokens(chosen));

  function setTools(names: string[], on: boolean) {
    const rest = allowed.filter((n) => !names.includes(n));
    allowed = on ? [...rest, ...names] : rest;
  }

  /** A tool's name without the `mcp__<server>__` prefix its group already shows. */
  function shortName(name: string): string {
    return name.replace(/^mcp__.+?__/, "");
  }
</script>

<div class="picker" role="group" aria-label="Tools to send">
  {#if available === null}
    <p class="hint">Looking up your tools…</p>
  {:else if available.length === 0}
    <p class="hint">No tools are available right now.</p>
  {:else}
    <div class="top">
      <input
        type="search"
        bind:value={query}
        placeholder="Search tools"
        aria-label="Search tools"
        autocomplete="off"
        spellcheck="false"
      />
      <p class="hint" role="status">
        {chosen.length} of {available.length} selected · about {tokens.toLocaleString()} tokens sent with
        every message
      </p>
    </div>
    {#if groups.length === 0}
      <p class="hint">No tool matches “{query.trim()}”.</p>
    {/if}
    {#each groups as g (g.group)}
      <fieldset>
        <legend>{groupLabel(g.group)}</legend>
        <div class="bulk">
          <button
            type="button"
            class="text"
            onclick={() =>
              setTools(
                g.tools.map((t) => t.name),
                true,
              )}
          >
            All
          </button>
          <button
            type="button"
            class="text"
            onclick={() =>
              setTools(
                g.tools.map((t) => t.name),
                false,
              )}
          >
            None
          </button>
        </div>
        {#each g.tools as t (t.name)}
          <label class="tool" title={t.description}>
            <input
              type="checkbox"
              checked={allowed.includes(t.name)}
              onchange={(e) => setTools([t.name], e.currentTarget.checked)}
            />
            <span>{shortName(t.name)}</span>
          </label>
        {/each}
      </fieldset>
    {/each}
  {/if}
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    max-height: var(--size-tool-picker-max);
    overflow-y: auto;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  /* The search and the count stay in view while the list scrolls. */
  .top {
    position: sticky;
    top: calc(-1 * var(--space-3));
    z-index: var(--z-raised);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: calc(-1 * var(--space-3)) calc(-1 * var(--space-3)) var(--space-0);
    padding: var(--space-3);
    background: var(--color-bg);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .top input {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .hint {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: var(--space-0);
    padding: var(--space-0);
    border: none;
  }
  legend {
    font-weight: var(--font-weight-semibold);
  }
  .bulk {
    display: flex;
    gap: var(--space-3);
  }
  button.text {
    padding: var(--space-0);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-accent);
    background: transparent;
    border: none;
    cursor: pointer;
  }
  label.tool {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--font-size-sm);
  }
</style>
