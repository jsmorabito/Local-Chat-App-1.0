<script lang="ts">
  // The floating window's chat list: a card under the title bar with a search box, a row for a
  // new chat, and the chats that match. The highlight follows the arrow keys while the cursor
  // stays in the search box; Enter opens the highlighted row.
  import { onMount } from "svelte";
  import type { SidebarItem } from "../lib/chatList";

  interface Props {
    /** The chats to choose from. */
    items: SidebarItem[];
    /** The open chat's key; unset for a new chat. */
    current: string | undefined;
    /** Opens a chat, or a new one when no key is given. */
    onchoose: (key: string | undefined) => void;
  }
  let { items, current, onchoose }: Props = $props();

  /** The most chats listed at once; searching narrows them. */
  const MAX_SHOWN = 40;

  let query = $state("");
  let active = $state(0);
  let input: HTMLInputElement | undefined = $state(undefined);
  let list: HTMLUListElement | undefined = $state(undefined);

  const found = $derived(
    items
      .filter((i) => i.title.toLowerCase().includes(query.trim().toLowerCase()))
      .slice(0, MAX_SHOWN),
  );
  // The new chat row first, then the matches.
  const rowCount = $derived(found.length + 1);
  // Typing can shrink the list under the highlighted row.
  const at = $derived(Math.min(active, rowCount - 1));

  function pick(n: number) {
    onchoose(n === 0 ? undefined : found[n - 1]?.key);
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      active = (at + step + rowCount) % rowCount;
      queueMicrotask(() =>
        list?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }),
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(at);
    }
  }

  onMount(() => input?.focus());
</script>

<div class="drop">
  <input
    bind:this={input}
    bind:value={query}
    oninput={() => (active = 0)}
    {onkeydown}
    type="search"
    placeholder="Search chats"
    aria-label="Search chats"
    autocomplete="off"
    spellcheck="false"
  />
  <ul bind:this={list} role="listbox" aria-label="Chats">
    <li class="heading" role="presentation">Chats</li>
    <li role="presentation">
      <button
        type="button"
        role="option"
        aria-selected={at === 0}
        class:active={at === 0}
        tabindex="-1"
        onpointermove={() => (active = 0)}
        onclick={() => pick(0)}
      >
        <span class="t">New chat</span>
        <span class="sub">
          {#if current === undefined}<span class="dot" aria-hidden="true"></span>Current ·{/if}
          Start from a blank message
        </span>
      </button>
    </li>
    {#each found as item, n (item.key)}
      <li role="presentation">
        <button
          type="button"
          role="option"
          aria-selected={n + 1 === at}
          class:active={n + 1 === at}
          tabindex="-1"
          onpointermove={() => (active = n + 1)}
          onclick={() => pick(n + 1)}
        >
          <span class="t">{item.title}</span>
          <span class="sub">
            {#if item.key === current}<span class="dot" aria-hidden="true"></span>Current ·{/if}
            {new Date(item.updated).toLocaleDateString()}
          </span>
        </button>
      </li>
    {:else}
      <li class="none" role="presentation">No chats match.</li>
    {/each}
  </ul>
</div>

<style>
  /* A card under the title bar, like the action panel. */
  .drop {
    position: absolute;
    top: var(--size-quick-bar);
    right: var(--space-0);
    left: var(--space-0);
    z-index: var(--z-popover);
    display: flex;
    flex-direction: column;
    width: min(var(--size-action-panel), calc(100% - var(--space-6)));
    max-height: calc(100% - var(--size-quick-bar) - var(--space-4));
    margin: var(--space-0) auto;
    overflow: hidden;
    color: var(--color-text);
    /* Frosted glass, so what is behind the menu is blurred rather than showing through. */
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
  .heading {
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  button {
    display: flex;
    flex-direction: column;
    gap: var(--space-0);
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
  .t,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .dot {
    flex: none;
    width: var(--space-1);
    height: var(--space-1);
    background: var(--color-accent);
    border-radius: var(--radius-full);
  }
  .none {
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
</style>
