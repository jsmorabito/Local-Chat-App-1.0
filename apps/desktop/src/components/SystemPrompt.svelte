<script lang="ts">
  import Modal from "./Modal.svelte";

  // The chat's own system prompt (task 4.2), edited in a dialog opened from the chat's ⋯ menu
  // (or, for a new chat, the button under the message box). Without one, the default from
  // Settings is used.
  interface Props {
    /** This chat's override; undefined means it uses the default. */
    value: string | undefined;
    /** The default from Settings, shown as the placeholder. */
    fallback: string | null;
    disabled?: boolean;
    onSave: (prompt: string | null) => void | Promise<void>;
    onClose: () => void;
  }
  let { value, fallback, disabled = false, onSave, onClose }: Props = $props();

  // svelte-ignore state_referenced_locally
  let draft = $state(value ?? "");
  const custom = $derived(value !== undefined && value.trim() !== "");
  let field: HTMLTextAreaElement | undefined = $state();

  $effect(() => {
    field?.focus();
  });

  async function save() {
    await onSave(draft.trim() ? draft : null);
    onClose();
  }

  async function useDefault() {
    draft = "";
    await onSave(null);
    onClose();
  }
</script>

<Modal title="System prompt" {onClose} wide>
  <div class="editor">
    <textarea
      aria-label="System prompt for this chat"
      bind:this={field}
      bind:value={draft}
      rows="6"
      maxlength="100000"
      placeholder={fallback ?? "No default system prompt is set in Settings › General."}></textarea>
    <p class="hint">
      Sent with every message in this chat and saved in its file. Leave empty to use the default{fallback
        ? ""
        : " (there is none yet)"}.
    </p>
    <div class="actions">
      <button type="button" class="primary" onclick={save} {disabled}>Save</button>
      {#if custom}
        <button type="button" onclick={useDefault} {disabled}>Use the default</button>
      {/if}
      <button type="button" onclick={onClose}>Cancel</button>
    </div>
  </div>
</Modal>

<style>
  .editor {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  textarea {
    resize: vertical;
    padding: var(--space-2);
    font: inherit;
    line-height: var(--line-height-normal);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .hint {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .actions {
    display: flex;
    gap: var(--space-2);
  }
  .actions button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .actions button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
</style>
