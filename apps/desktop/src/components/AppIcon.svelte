<script lang="ts">
  // An app's own icon, or a plain square while it loads or if the app has none.
  import { appIcon } from "../lib/backend";

  interface Props {
    /** The app's path, from the app search. */
    path: string;
    /** The path of a 16×16 line icon to show until (or instead of) the app's own. */
    fallback: string;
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
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d={fallback} /></svg>
{/if}

<style>
  img,
  svg {
    flex: none;
    width: var(--size-icon-md);
    height: var(--size-icon-md);
  }
  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
