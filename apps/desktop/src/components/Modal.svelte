<script lang="ts">
  // A dialog over the whole window: a titled card on a dimmed backdrop. Escape, the close button
  // or a click outside the card closes it. A required one can't be closed, and keeps the keyboard.
  import Icon from "./Icon.svelte";
  import type { Snippet } from "svelte";

  let {
    title,
    onClose,
    wide = false,
    required = false,
    children,
  }: {
    title: string;
    /** Unset for a required dialog. */
    onClose?: () => void;
    /** For longer reading, like the changelog. */
    wide?: boolean;
    /** It has to be answered: no close button, and Tab stays inside. */
    required?: boolean;
    children: Snippet;
  } = $props();

  const id = `modal-${crypto.randomUUID()}`;
  let card: HTMLDivElement | undefined = $state();

  /**
   * Moves the dialog to the end of the page, so it covers the whole window wherever it's used:
   * inside a section with its own layer (the chat isolates its layers for the glyph background),
   * z-index only ranks within that section, under the title bar and sidebar toggle.
   */
  function toBody(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  /** Tab goes round the dialog's own controls, never to the app behind it. */
  function keepInside(e: KeyboardEvent) {
    const controls = [
      ...(card?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]",
      ) ?? []),
    ];
    const at = controls.indexOf(document.activeElement as HTMLElement);
    const edge = e.shiftKey ? at <= 0 : at < 0 || at === controls.length - 1;
    if (!edge) return;
    e.preventDefault();
    (controls[e.shiftKey ? controls.length - 1 : 0] ?? card)?.focus();
  }

  $effect(() => {
    // Focus the card unless something inside it (a text field) already took focus.
    if (card && !card.contains(document.activeElement)) card.focus();
  });
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (!required) onClose?.();
    } else if (e.key === "Tab" && required) keepInside(e);
  }}
/>

<div
  class="backdrop"
  role="presentation"
  use:toBody
  onclick={(e) => e.target === e.currentTarget && !required && onClose?.()}
>
  <div
    class="card"
    class:wide
    role="dialog"
    aria-modal="true"
    aria-labelledby={id}
    tabindex="-1"
    bind:this={card}
  >
    <header>
      <h2 {id}>{title}</h2>
      {#if !required}
        <button type="button" class="close" aria-label="Close" onclick={onClose}>
          <Icon name="x" />
        </button>
      {/if}
    </header>
    <div class="body">
      {@render children()}
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: var(--space-0);
    z-index: var(--z-modal);
    display: grid;
    place-items: center;
    padding: var(--space-4);
    background: var(--color-overlay);
  }
  .card {
    display: flex;
    flex-direction: column;
    width: min(100%, var(--size-modal));
    /* The window's height less the backdrop's padding, so a long body scrolls inside the card
       instead of running off the screen (a percentage wouldn't resolve in the centring grid). */
    max-height: calc(100vh - var(--space-4) * 2);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    outline: none;
  }
  .card.wide {
    width: min(100%, var(--size-modal-wide));
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-4) var(--space-4) var(--space-2) var(--space-5);
  }
  h2 {
    margin: var(--space-0);
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
  }
  .body {
    /* Lets the body shrink below its content in the card's column, so it scrolls. */
    min-height: var(--space-0);
    overflow-y: auto;
    padding: var(--space-0) var(--space-5) var(--space-5);
  }
  .close {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--size-control);
    height: var(--size-control);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .close:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .close :global(svg) {
    width: var(--size-icon);
    height: var(--size-icon);
  }
</style>
