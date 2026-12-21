<script lang="ts">
  // The corner of a quick window's bar where macOS draws the traffic lights. Linux windows have no
  // native title bar here, so the same room holds a Close button instead.
  import { quickHide } from "../lib/backend";
  import Icon from "./Icon.svelte";

  const own = navigator.userAgent.includes("Linux");
</script>

<span class="lights" aria-hidden={own ? undefined : "true"}>
  {#if own}
    <button
      type="button"
      class="close"
      aria-label="Close"
      data-tauri-drag-region="false"
      onclick={() => void quickHide()}
    >
      <Icon name="x" />
    </button>
  {/if}
</span>

<style>
  .lights {
    display: flex;
    flex: none;
    align-items: center;
    width: var(--size-quick-lights);
    align-self: stretch;
    padding-left: var(--space-3);
  }
  .close {
    display: inline-flex;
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
