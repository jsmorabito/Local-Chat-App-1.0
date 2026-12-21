<script lang="ts">
  // A line icon, by its Lucide name (see `lib/icons.ts`). It is as big as `--size-icon` unless
  // `size` says otherwise (or the parent sizes the `svg` with `:global`), and it takes its colour
  // from the text around it, with a line `--size-icon-stroke` pixels wide. An unknown name draws a page, so a typo in a documentation
  // frontmatter doesn't leave a hole.
  import { ICONS, hasIcon } from "../lib/icons";

  let {
    name,
    size = "var(--size-icon)",
    class: className = "",
  }: { name: string; size?: string; class?: string } = $props();

  const nodes = $derived(hasIcon(name) ? ICONS[name] : ICONS.file);
</script>

<svg
  class={className}
  viewBox="0 0 24 24"
  style:width={size}
  style:height={size}
  aria-hidden="true"
>
  {#each nodes as [tag, attrs], i (i)}
    <svelte:element this={tag} {...attrs} />
  {/each}
</svg>

<style>
  svg {
    flex: none;
    fill: none;
    stroke: currentColor;
    /* The line is the same number of pixels at every size (see the rule below), so an icon
       weighs the same whether it sits in a button or beside a heading. */
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  svg :global(*) {
    vector-effect: non-scaling-stroke;
  }
</style>
