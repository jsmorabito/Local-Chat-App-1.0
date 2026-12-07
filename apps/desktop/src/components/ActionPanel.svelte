<script lang="ts">
  // A ⌘K palette: search the actions that apply right now, move with the arrow keys, run one
  // with Enter or a click. The window decides which actions it offers and what they do.
  import { onMount } from "svelte";

  export interface PanelAction {
    id: string;
    label: string;
    /** The path of a 16×16 line icon. */
    icon: string;
    /** The key combination to show, such as "⌘N"; the window handles the key itself. */
    shortcut?: string;
    run: () => void;
  }

  interface Props {
    actions: PanelAction[];
    onclose: () => void;
  }
  let { actions, onclose }: Props = $props();

  let query = $state("");
  let active = $state(0);
  let input: HTMLInputElement | undefined = $state(undefined);
  let list: HTMLUListElement | undefined = $state(undefined);

  const shown = $derived(
    actions.filter((a) => a.label.toLowerCase().includes(query.trim().toLowerCase())),
  );
  // Typing can shrink the list under the highlighted row.
  const current = $derived(Math.min(active, Math.max(shown.length - 1, 0)));

  function run(action: PanelAction | undefined) {
    if (!action) return;
    onclose();
    action.run();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (shown.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      active = (current + step + shown.length) % shown.length;
      queueMicrotask(() =>
        list?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }),
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(shown[current]);
    }
  }

  onMount(() => input?.focus());
</script>

<!-- A popover, not a dialog: the backdrop closes it, and so does Escape (the window handles
     that key). -->
<div class="backdrop" role="presentation" onpointerdown={onclose}></div>
<div class="panel" role="group" aria-label="Actions">
  <input
    bind:this={input}
    bind:value={query}
    oninput={() => (active = 0)}
    {onkeydown}
    type="text"
    placeholder="Search for actions…"
    aria-label="Search for actions"
    autocomplete="off"
    spellcheck="false"
  />
  <ul bind:this={list} role="listbox" aria-label="Actions">
    {#each shown as action, n (action.id)}
      <li role="presentation">
        <button
          type="button"
          role="option"
          aria-selected={n === current}
          class:active={n === current}
          tabindex="-1"
          onpointermove={() => (active = n)}
          onclick={() => run(action)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d={action.icon} /></svg>
          <span class="label">{action.label}</span>
          {#if action.shortcut}<kbd>{action.shortcut}</kbd>{/if}
        </button>
      </li>
    {:else}
      <li class="none">No actions match.</li>
    {/each}
  </ul>
</div>

<style>
  .backdrop {
    position: absolute;
    inset: 0;
    z-index: var(--z-menu);
  }
  .panel {
    position: absolute;
    top: var(--size-quick-bar);
    right: var(--space-0);
    left: var(--space-0);
    z-index: var(--z-menu);
    display: flex;
    flex-direction: column;
    width: min(var(--size-action-panel), calc(100% - var(--space-6)));
    margin: var(--space-0) auto;
    max-height: calc(100% - var(--size-quick-bar) - var(--space-4));
    overflow: hidden;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  input {
    flex: none;
    padding: var(--space-3) var(--space-4);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: none;
    border: none;
    border-bottom: var(--border-width) solid var(--color-border);
    outline: none;
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-2);
    overflow-y: auto;
    list-style: none;
  }
  button {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button.active {
    background: var(--color-bg-subtle);
  }
  svg {
    flex: none;
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  kbd {
    flex: none;
    padding: var(--space-0) var(--space-1);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-sm);
  }
  .none {
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
</style>
