<script lang="ts">
  // An app's own icon, or a plain square while it loads or if the app has none.
  import { appIcon } from "../lib/backend";
  import Icon from "./Icon.svelte";
  import type { IconName } from "../lib/icons";

  interface Props {
    /** The app's path, from the app search. */
    path: string;
    /** The Lucide icon to show until (or instead of) the app's own. */
    fallback: IconName;
  }
  let { path, fallback }: Props = $props();

  let url = $state<string | null>(null);
  $effect(() => {
    const wanted = path;
    url = null;
    let live = true;
    void appIcon(wanted).then((found) => {
      if (live) url = found;
    });
    return () => {
      live = false;
    };
  });
</script>

{#if url}
  <img src={url} alt="" />
{:else}
  <Icon name={fallback} size="var(--size-icon-md)" />
{/if}

<style>
  img {
    flex: none;
    width: var(--size-icon-md);
    height: var(--size-icon-md);
  }
</style>
