<script lang="ts">
  // A text box, white and shaped like a button (the look is in styles/base.css, under `.ui-input`).
  // With `rows` it is a multi-line box.
  import type { HTMLInputAttributes } from "svelte/elements";

  let {
    value = $bindable(""),
    rows,
    invalid = false,
    ...rest
  }: { value?: string; rows?: number; invalid?: boolean } & Omit<
    HTMLInputAttributes,
    "value" | "rows"
  > = $props();
</script>

{#if rows}
  <textarea
    class="ui-input"
    {rows}
    bind:value
    placeholder={rest.placeholder}
    id={rest.id}
    aria-label={rest["aria-label"]}
    aria-invalid={invalid || undefined}></textarea>
{:else}
  <input class="ui-input" bind:value aria-invalid={invalid || undefined} {...rest} />
{/if}
