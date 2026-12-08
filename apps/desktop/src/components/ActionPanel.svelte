<script lang="ts">
  // A ⌘K palette: search the actions that apply right now, move with the arrow keys, run one
  // with Enter or a click. The window decides which actions it offers and what they do.
  import { onMount } from "svelte";
  import AppIcon from "./AppIcon.svelte";

  export interface PanelAction {
    id: string;
    label: string;
    /** The path of a 16×16 line icon. */
    icon: string;
    /** The key combination to show, such as "⌘N"; the window handles the key itself. */
    shortcut?: string;
    /** An installed app's path: the row then shows that app's own icon (`icon` until it loads). */
    appPath?: string;
    /** A heading to show above this row when the row before it has a different one. */
    section?: string;
    run: () => void;
  }

  interface Props {
    actions: PanelAction[];
    /** More rows for what is typed (installed apps, say), shown after the matching actions. */
    more?: (query: string) => Promise<PanelAction[]>;
    onclose: () => void;
  }
  let { actions, more, onclose }: Props = $props();

  let query = $state("");
  let active = $state(0);
  let input: HTMLInputElement | undefined = $state(undefined);
  let list: HTMLUListElement | undefined = $state(undefined);

  /** The rows `more` gave for the latest query; the last ones stay until the next arrive. */
  let extra = $state<PanelAction[]>([]);
  /** Counts the questions asked, so an answer to an earlier one is dropped. */
  let asked = 0;
  /** The latest question, so Enter can wait for it instead of picking from an older list. */
  let pending: Promise<void> = Promise.resolve();
  $effect(() => {
    const text = query.trim();
    const ask = more;
    const turn = ++asked;
    if (!ask || !text) {
      extra = [];
      pending = Promise.resolve();
      return;
    }
    pending = ask(text)
      .then((rows) => {
        if (turn === asked) extra = rows;
      })
      .catch(() => {
        if (turn === asked) extra = [];
      });
  });

  const shown = $derived([
    ...actions.filter((a) => a.label.toLowerCase().includes(query.trim().toLowerCase())),
    ...extra,
  ]);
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
      // The apps listed may be for an earlier letter; wait for the ones for what is typed.
      void pending.then(() => run(shown[current]));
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
    placeholder={more ? "Search for actions or apps…" : "Search for actions…"}
    aria-label="Search for actions"
    autocomplete="off"
    spellcheck="false"
  />
  <ul bind:this={list} role="listbox" aria-label="Actions">
    {#each shown as action, n (action.id)}
      {#if action.section && action.section !== shown[n - 1]?.section}
        <li class="section" role="presentation">{action.section}</li>
      {/if}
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
          {#if action.appPath}
            <AppIcon path={action.appPath} fallback={action.icon} />
          {:else}
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d={action.icon} /></svg>
          {/if}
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
    /* Frosted glass, so what is behind it is blurred rather than showing through. */
    background: var(--color-glass-menu);
    backdrop-filter: blur(var(--size-blur-menu)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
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
    background: var(--color-glass-hover);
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
  .section {
    padding: var(--space-2) var(--space-3) var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .none {
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
</style>
