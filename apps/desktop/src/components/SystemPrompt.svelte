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
    aria-label="System prompt: {custom ? "this chat's own" : fallback ? 'default' : 'none'}"
    title="Chat settings: system prompt"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path
        d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
      />
    </svg>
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
  /* In the window's title bar, top right, over the chat pane. */
  .system-prompt {
    position: absolute;
    top: var(--space-0);
    right: var(--space-0);
    z-index: var(--z-popover);
    display: flex;
    align-items: center;
    justify-content: flex-end;
    height: max(var(--size-titlebar), 2.5rem);
    padding: var(--space-0) var(--space-3);
  }
  .toggle {
    display: inline-flex;
    padding: var(--space-1);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    cursor: pointer;
  }
  .toggle svg {
    width: var(--size-icon-sm);
    height: var(--size-icon-sm);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .toggle:hover {
    color: var(--color-text);
  }
  .panel {
    position: absolute;
    top: 100%;
    right: var(--space-3);
    z-index: var(--z-raised);
    width: min(28rem, 90vw);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-top: var(--space-1);
    padding: var(--space-3);
    background: var(--color-surface);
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
