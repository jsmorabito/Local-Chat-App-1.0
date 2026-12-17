<script lang="ts">
  // Asks before something that is hard to undo. The buttons say what they do ("Remove folder",
  // "Keep it"), and nothing is focused, so Enter doesn't pick an answer for you.
  import type { Snippet } from "svelte";
  import Button from "./ui/Button.svelte";
  import Modal from "./Modal.svelte";

  let {
    title,
    confirmLabel,
    cancelLabel = "Cancel",
    danger = false,
    onConfirm,
    onCancel,
    children,
  }: {
    title: string;
    /** What the confirming button does, in the user's words. */
    confirmLabel: string;
    cancelLabel?: string;
    /** Draws the confirming button in the warning color. */
    danger?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    children: Snippet;
  } = $props();
</script>

<Modal {title} onClose={onCancel}>
  <div class="message">{@render children()}</div>
  <div class="actions">
    <Button onclick={onCancel}>{cancelLabel}</Button>
    <Button variant={danger ? "danger" : "primary"} onclick={onConfirm}>{confirmLabel}</Button>
  </div>
</Modal>

<style>
  .message {
    color: var(--color-text);
  }
  .message :global(p) {
    margin: var(--space-0) var(--space-0) var(--space-2);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-4);
  }
</style>
