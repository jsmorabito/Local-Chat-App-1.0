<script lang="ts">
  // A message sent while a reply is still running, waiting under the chat until it can go.
  import Button from "./ui/Button.svelte";

  let {
    text,
    redirecting,
    onUndo,
  }: {
    text: string;
    /** The reply was asked to wrap up so this goes next; otherwise it waits for the reply to end. */
    redirecting: boolean;
    onUndo: () => void;
  } = $props();
</script>

<div class="queued" role="status">
  <span class="label"
    >{redirecting ? "Sending after the current step" : "Sends when it's done"}</span
  >
  <span class="text" title={text}>{text}</span>
  <Button size="sm" onclick={onUndo}>Undo</Button>
</div>

<style>
  .queued {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin: var(--space-0) var(--space-0) var(--space-3);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .label {
    flex: none;
    color: var(--color-text-muted);
  }
  .text {
    flex: 1;
    min-width: var(--space-0);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
