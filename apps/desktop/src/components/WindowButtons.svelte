<script lang="ts">
  // The main window's traffic lights on Linux, where the title bar is merged into the top row and
  // there are no native ones (macOS floats its own over the same corner).
  import { windowControl } from "../lib/backend";
  import Icon from "./Icon.svelte";

  let focused = $state(document.hasFocus());
  // Like native window buttons, a click must not take focus from the message box.
  const keepFocus = (e: MouseEvent) => e.preventDefault();
  const BUTTONS = [
    { action: "close", label: "Close window", icon: "x" },
    { action: "minimize", label: "Minimize window", icon: "minus" },
    { action: "toggle-maximize", label: "Maximize window", icon: "plus" },
  ] as const;
</script>

<svelte:window onfocus={() => (focused = true)} onblur={() => (focused = false)} />

<div class="buttons" class:blurred={!focused}>
  {#each BUTTONS as b (b.action)}
    <button
      type="button"
      tabindex="-1"
      class={b.action}
      title={b.label}
      aria-label={b.label}
      onmousedown={keepFocus}
      onclick={() => void windowControl(b.action)}
    >
      <!-- The size has to be given here: the icon sets it on itself, which a style can't undo. -->
      <Icon name={b.icon} size="100%" />
    </button>
  {/each}
</div>

<style>
  .buttons {
    position: fixed;
    top: calc((var(--size-titlebar) - var(--size-window-button)) / 2);
    left: var(--size-window-buttons-left);
    z-index: var(--z-window-buttons);
    display: flex;
    gap: var(--size-window-button-gap);
  }
  button {
    display: grid;
    place-items: center;
    width: var(--size-window-button);
    height: var(--size-window-button);
    padding: var(--space-0);
    border: none;
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .close {
    background: var(--color-light-close);
  }
  .minimize {
    background: var(--color-light-min);
  }
  .toggle-maximize {
    background: var(--color-light-max);
  }
  .blurred:not(:hover) button {
    background: var(--color-light-off);
  }
  button :global(svg) {
    color: var(--color-light-glyph);
    stroke-width: var(--border-width-medium);
    opacity: 0;
  }
  .buttons:hover button :global(svg) {
    opacity: 1;
  }
</style>
