<script lang="ts">
  // Settings › Obsidian: off until turned on. Then it lists the vaults Obsidian knows, and the
  // floating note can open the ones you approve here.
  import { onMount } from "svelte";
  import {
    obsidianSetApproved,
    obsidianSetNewNoteFolder,
    obsidianVaults,
    saveSettings,
    type Settings,
    type Vault,
  } from "../lib/backend";

  interface Props {
    settings: Settings;
    onsettings: (settings: Settings) => void;
  }
  let { settings, onsettings }: Props = $props();

  let vaults = $state<Vault[]>([]);
  let error = $state<string | null>(null);
  const enabled = $derived(settings.obsidian?.enabled ?? false);

  async function refresh() {
    vaults = enabled ? await obsidianVaults() : [];
  }

  async function toggle(on: boolean) {
    error = null;
    const next = $state.snapshot(settings) as Settings;
    next.obsidian = { ...next.obsidian, enabled: on };
    try {
      onsettings(await saveSettings(next));
      await refresh();
    } catch (e) {
      error = String(e);
    }
  }

  async function approve(vault: Vault, approved: boolean) {
    error = null;
    try {
      vaults = await obsidianSetApproved(vault.id, approved);
    } catch (e) {
      error = String(e);
    }
  }

  async function setFolder(vault: Vault, input: HTMLInputElement) {
    error = null;
    if (input.value.trim() === vault.newNoteFolder) return;
    try {
      vaults = await obsidianSetNewNoteFolder(vault.id, input.value);
      // The app tidies the path ("Inbox/" becomes "Inbox"), so show what it kept.
      const kept = vaults.find((v) => v.id === vault.id)?.newNoteFolder;
      if (kept !== undefined) input.value = kept;
    } catch (e) {
      error = String(e);
    }
  }

  onMount(() => void refresh());
</script>

<fieldset class="stacked">
  <legend>Obsidian</legend>
  <label>
    <input
      type="checkbox"
      checked={enabled}
      onchange={(e) => void toggle(e.currentTarget.checked)}
    />
    Open notes from my Obsidian vaults in the floating note
  </label>
  {#if enabled}
    {#if vaults.length === 0}
      <p class="hint">
        No vaults found. Open Obsidian once so it lists them, then reopen this page.
      </p>
    {:else}
      {#each vaults as vault (vault.id)}
        <label title={vault.path}>
          <input
            type="checkbox"
            checked={vault.approved}
            onchange={(e) => void approve(vault, e.currentTarget.checked)}
          />
          {vault.name}
        </label>
        {#if vault.approved}
          <label class="folder">
            New notes in
            <input
              type="text"
              value={vault.newNoteFolder}
              placeholder="Vault root"
              aria-label={`Folder for new notes in ${vault.name}`}
              autocomplete="off"
              spellcheck="false"
              onchange={(e) => void setFolder(vault, e.currentTarget)}
            />
          </label>
        {/if}
      {/each}
    {/if}
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <p class="hint">
    Only the vaults you tick can be opened, and only from the floating note: you pick a note and
    edit it there. The assistant can't read them unless you also add the vault as a chat folder.
    Obsidian's own settings folder is never touched. When a search finds no note, the floating note
    can create one in a vault you ticked, in the folder set above (a path inside the vault, such as
    Inbox/Ideas; it is made if it doesn't exist).
  </p>
</fieldset>

<style>
  fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  legend {
    padding: var(--space-0) var(--space-1);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .folder {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding-left: var(--space-6);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .folder input {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .hint {
    margin: var(--space-0);
    color: var(--color-text-muted);
  }
  .error {
    margin: var(--space-0);
    color: var(--color-danger);
  }
</style>
