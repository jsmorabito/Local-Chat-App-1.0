<script lang="ts">
  // The chat's own system prompt (task 4.2). Without one, the default from Settings is used.
  interface Props {
    /** This chat's override; undefined means it uses the default. */
    value: string | undefined;
    /** The default from Settings, shown as the placeholder. */
    fallback: string | null;
    disabled?: boolean;
    onSave: (prompt: string | null) => void | Promise<void>;
  }
  let { value, fallback, disabled = false, onSave }: Props = $props();

  let expanded = $state(false);
  let draft = $state("");
  const custom = $derived(value !== undefined && value.trim() !== "");

  function toggle() {
    expanded = !expanded;
    if (expanded) draft = value ?? "";
  }

  async function save() {
    await onSave(draft.trim() ? draft : null);
    expanded = false;
  }

  async function useDefault() {
    draft = "";
    await onSave(null);
    expanded = false;
  }
</script>

<div class="system-prompt">
  <button
    type="button"
    class="toggle"
    aria-expanded={expanded}
    aria-controls="system-prompt-panel"
    {disabled}
    onclick={toggle}
  >
    System prompt: {custom ? "this chat's own" : fallback ? "default" : "none"}
  </button>
  {#if expanded}
    <div class="panel" id="system-prompt-panel">
      <textarea
        aria-label="System prompt for this chat"
        bind:value={draft}
        rows="4"
        maxlength="100000"
        placeholder={fallback ?? "No default system prompt is set in Settings › General."}
      ></textarea>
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
        <button type="button" onclick={() => (expanded = false)}>Cancel</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .system-prompt {
    max-width: var(--size-content-max);
    margin: var(--space-0) auto;
    padding: var(--space-2) var(--space-4) var(--space-0);
  }
  .toggle {
    padding: var(--space-0);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    cursor: pointer;
  }
  .toggle:hover {
    color: var(--color-text);
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-top: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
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
