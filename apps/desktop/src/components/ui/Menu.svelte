<script lang="ts">
  // A button that opens a short list of actions (see MenuList for the keyboard behaviour).
  import { flushSync, type Snippet } from "svelte";
  import MenuList, { type MenuEntry } from "./MenuList.svelte";

  let {
    label,
    items,
    placement = "below-end",
    trigger,
  }: {
    /** What the button is called for a screen reader, such as "More actions". */
    label: string;
    items: MenuEntry[];
    placement?: "below-end" | "below-start" | "above-start" | "above-end";
    /** The button's face. Defaults to three dots. */
    trigger?: Snippet;
  } = $props();

  const menuId = `menu-${crypto.randomUUID()}`;
  let open = $state(false);
  let autofocusLast = $state(false);
  let root = $state<HTMLElement>();
  let button = $state<HTMLButtonElement>();

  function close(refocus: boolean) {
    open = false;
    if (refocus) {
      // Take the menu out first, so Tab carries on from the button and not through the menu.
      flushSync();
      button?.focus();
    }
  }

  // On the button, Down and Up open the menu.
  function onkey(e: KeyboardEvent) {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      autofocusLast = e.key === "ArrowUp";
      open = true;
    }
  }
</script>

<span class="menu-root" bind:this={root} onkeydown={onkey} role="presentation">
  <button
    type="button"
    class="trigger"
    bind:this={button}
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={open ? menuId : undefined}
    onclick={() => {
      autofocusLast = false;
      open = !open;
    }}
  >
    {#if trigger}{@render trigger()}{:else}<svg viewBox="0 0 24 24" aria-hidden="true"
        ><circle cx="5" cy="12" r="1.75" /><circle cx="12" cy="12" r="1.75" /><circle
          cx="19"
          cy="12"
          r="1.75"
        /></svg
      >{/if}
  </button>
  {#if open}
    <MenuList
      {items}
      {label}
      {placement}
      id={menuId}
      ignore={root}
      autofocus={autofocusLast ? "last" : "first"}
      onclose={close}
    />
  {/if}
</span>

<style>
  .menu-root {
    position: relative;
    display: inline-flex;
  }
  .trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--size-control);
    min-height: var(--size-control);
    padding: var(--space-0) var(--space-2);
    font: inherit;
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .trigger:hover,
  .trigger[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: currentColor;
  }
</style>
