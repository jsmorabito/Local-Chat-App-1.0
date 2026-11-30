<script lang="ts">
  import type { ShortcutGroup } from "../lib/shortcuts";

  let { groups, onClose }: { groups: ShortcutGroup[]; onClose: () => void } = $props();
  let dialog: HTMLDivElement | undefined = $state();

  $effect(() => {
    dialog?.focus();
  });
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }}
/>

<!-- Clicking outside the card closes it. -->
<div
  class="backdrop"
  role="presentation"
  onclick={(e) => e.target === e.currentTarget && onClose()}
>
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="shortcuts-title"
    tabindex="-1"
    bind:this={dialog}
  >
    <header>
      <h2 id="shortcuts-title">Keyboard shortcuts</h2>
      <button type="button" class="close" aria-label="Close" onclick={onClose}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </header>
    {#each groups as group (group.title)}
      <section>
        <h3>{group.title}</h3>
        <dl>
          {#each group.shortcuts as s (s.what)}
            <div class="row">
              <dt>{s.what}</dt>
              <dd>
                {#each s.keys as k, i (i)}<kbd>{k}</kbd>{/each}
              </dd>
            </div>
          {/each}
        </dl>
      </section>
    {/each}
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
  .dialog {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    width: min(100%, var(--size-field-max));
    max-height: 100%;
    overflow-y: auto;
    padding: var(--space-5);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    outline: none;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: var(--space-0);
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
  }
  h3 {
    margin: var(--space-0) var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-faint);
  }
  dl {
    margin: var(--space-0);
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-1) var(--space-0);
    font-size: var(--font-size-sm);
  }
  dd {
    display: flex;
    gap: var(--space-1);
    margin: var(--space-0);
  }
  kbd {
    min-width: var(--size-icon-md);
    padding: var(--space-0) var(--space-1);
    font: inherit;
    font-size: var(--font-size-xs);
    text-align: center;
    color: var(--color-text-muted);
    background: var(--color-bg-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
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
  .close svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
  }
</style>
