<script lang="ts">
  // The corner of a quick window's bar where macOS draws the traffic lights. Linux windows have no
  // native title bar here, so the same room holds the three dots: only Close works, as on the Mac.
  import { quickHide } from "../lib/backend";

  const own = navigator.userAgent.includes("Linux");
</script>

<span class="lights" aria-hidden={own ? undefined : "true"}>
  {#if own}
    <button
      type="button"
      class="dot close"
      aria-label="Close"
      data-tauri-drag-region="false"
      onclick={() => void quickHide()}
    ></button>
    <span class="dot off" aria-hidden="true"></span>
    <span class="dot off" aria-hidden="true"></span>
  {/if}
</span>

<style>
  .lights {
    display: flex;
    flex: none;
    gap: var(--space-2);
    align-items: center;
    width: var(--size-quick-lights);
    align-self: stretch;
    padding-left: var(--space-4);
  }
  .dot {
    flex: none;
    width: var(--size-light);
    height: var(--size-light);
    padding: var(--space-0);
    border: none;
    border-radius: var(--radius-full);
  }
  .close {
    background: var(--color-light-close);
    cursor: pointer;
  }
  .close:hover {
    filter: brightness(0.85);
  }
  /* Minimise and zoom are not offered, so they are dim, like an inactive Mac window's dots. */
  .off {
    background: var(--color-light-off);
    opacity: 0.4;
  }
</style>
