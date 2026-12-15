<script lang="ts">
  // Draws the messages from lib/toast.svelte.ts at the bottom of the window. Mount it once.
  import { dismiss, pause, resume, toasts } from "../../lib/toast.svelte";
</script>

<div class="toasts" aria-live="polite">
  {#each toasts.list as t (t.id)}
    <div
      class="toast {t.tone}"
      role={t.tone === "danger" ? "alert" : "status"}
      onmouseenter={() => pause(t.id)}
      onmouseleave={() => resume(t.id)}
      onfocusin={() => pause(t.id)}
      onfocusout={() => resume(t.id)}
    >
      <span>{t.message}</span>
      <button type="button" aria-label="Dismiss" onclick={() => dismiss(t.id)}>×</button>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    bottom: var(--space-4);
    right: var(--space-4);
    left: var(--space-4);
    z-index: var(--z-modal);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    pointer-events: none;
  }
  .toast {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-bg);
    background: var(--color-text);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    max-width: 100%;
    pointer-events: auto;
  }
  .toast span {
    min-width: var(--space-0);
    overflow-wrap: anywhere;
  }
  .toast.danger {
    color: var(--color-on-accent);
    background: var(--color-danger);
  }
  button {
    padding: var(--space-0);
    font: inherit;
    color: inherit;
    background: transparent;
    border: none;
    cursor: pointer;
  }
</style>
