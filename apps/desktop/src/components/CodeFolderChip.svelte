<script lang="ts">
  // The folder a coding chat works in, beside its title.
  import Icon from "./Icon.svelte";
  import { codeFolderInfo, type CodeFolderInfo } from "../lib/backend";

  let { id, disabled, onchoose }: { id: string; disabled: boolean; onchoose: () => void } =
    $props();

  /** Undefined while loading; null when the folder can't be found. */
  let folder = $state<CodeFolderInfo | null | undefined>();

  $effect(() => {
    const wanted = id;
    folder = undefined;
    void codeFolderInfo(wanted)
      .catch(() => null)
      .then((found) => {
        if (wanted === id) folder = found;
      });
  });
</script>

{#if folder}
  <span class="chip text-meta" title={folder.path}>
    <Icon name="folder" />
    {folder.label}
  </span>
{:else if folder === null}
  <button type="button" class="chip text-meta" {disabled} onclick={onchoose}>
    <Icon name="folder" />
    Choose the code folder
  </button>
{/if}

<style>
  .chip {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    color: var(--color-text-muted);
  }
</style>
