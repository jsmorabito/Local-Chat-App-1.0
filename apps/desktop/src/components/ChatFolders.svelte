<script lang="ts">
  import type { Library } from "../lib/backend";
  import Modal from "./Modal.svelte";

  // Which of your folders a chat's tools may use (its `folders` list), edited from a channel's
  // ⋯ menu. The app's backend reads the list from the chat file and blocks calls outside it.
  interface Props {
    /** The chat's list; undefined means it may use every folder. */
    value: string[] | undefined;
    /** Every folder in Settings › Libraries, chat folders and vaults. */
    libraries: Library[];
    disabled?: boolean;
    onSave: (folders: string[] | null) => void | Promise<void>;
    onClose: () => void;
  }
  let { value, libraries, disabled = false, onSave, onClose }: Props = $props();

  // svelte-ignore state_referenced_locally
  let limited = $state(value !== undefined);
  const known = (id: string) => libraries.some((l) => l.id === id);
  // svelte-ignore state_referenced_locally
  let chosen = $state<string[]>(value?.filter(known) ?? []);
  /** Folders chosen on another Mac (ids this Mac doesn't have): kept as they are. */
  // svelte-ignore state_referenced_locally
  const elsewhere = value?.filter((id) => !known(id)) ?? [];

  function toggle(id: string, on: boolean) {
    chosen = on ? [...chosen, id] : chosen.filter((c) => c !== id);
  }

  async function save() {
    const here = libraries.filter((l) => chosen.includes(l.id)).map((l) => l.id);
    await onSave(limited ? [...here, ...elsewhere] : null);
    onClose();
  }
</script>

<Modal title="Folders" {onClose}>
  <div class="editor">
    <p class="hint">Which of your folders the assistant can read and change in this chat.</p>
    <label class="choice">
      <input type="radio" name="scope" bind:group={limited} value={false} />
      Every folder
    </label>
    <label class="choice">
      <input type="radio" name="scope" bind:group={limited} value={true} />
      Only these
    </label>
    {#if libraries.length === 0}
      <p class="hint">Add chat folders and vaults in Settings › Libraries first.</p>
    {:else}
      <ul class="folders" aria-label="Folders">
        {#each libraries as lib (lib.id)}
          <li>
            <label class:off={!limited}>
              <input
                type="checkbox"
                disabled={!limited}
                checked={!limited || chosen.includes(lib.id)}
                onchange={(e) => toggle(lib.id, e.currentTarget.checked)}
              />
              <span>{lib.label}</span>
              <span class="kind">{lib.role === "vault" ? "Vault" : "Chat folder"}</span>
            </label>
          </li>
        {/each}
      </ul>
    {/if}
    {#if limited && elsewhere.length > 0}
      <p class="hint">
        Also keeps {elsewhere.length === 1 ? "a folder" : `${elsewhere.length} folders`} chosen on another
        Mac, which this Mac doesn't have.
      </p>
    {/if}
    {#if limited && chosen.length === 0}
      <p class="hint">With none chosen, the assistant can't use any folder here.</p>
    {/if}
    <div class="actions">
      <button type="button" class="primary" onclick={save} {disabled}>Save</button>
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
  .hint {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .choice,
  .folders label {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .folders {
    display: grid;
    gap: var(--space-1);
    margin: var(--space-0);
    padding: var(--space-0) var(--space-0) var(--space-0) var(--space-6);
    list-style: none;
  }
  .folders label.off {
    color: var(--color-text-muted);
  }
  .kind {
    margin-left: auto;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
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
