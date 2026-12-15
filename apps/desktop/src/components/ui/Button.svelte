<script lang="ts">
  // The one button. `primary` is the main action of a form, `secondary` is the quiet default,
  // `danger` removes or deletes, `link` reads as text. `size="sm"` is the small pill for actions at
  // the end of a row (Edit, Remove). With `href` it is a link that looks the same.
  import type { Snippet } from "svelte";
  import Spinner from "./Spinner.svelte";
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from "svelte/elements";

  let {
    variant = "secondary",
    size = "md",
    href,
    type = "button",
    disabled = false,
    loading = false,
    children,
    ...rest
  }: {
    variant?: "primary" | "secondary" | "danger" | "link";
    size?: "md" | "sm";
    href?: string;
    type?: "button" | "submit";
    disabled?: boolean;
    /** Shows a spinner and ignores clicks while something is being done. */
    loading?: boolean;
    children: Snippet;
  } & Omit<
    HTMLButtonAttributes & HTMLAnchorAttributes,
    "type" | "disabled" | "children"
  > = $props();
</script>

{#if href && !disabled}
  <a class="btn {variant} {size}" {href} {...rest}>{@render children()}</a>
{:else}
  <button
    class="btn {variant} {size}"
    {type}
    disabled={disabled || loading}
    aria-busy={loading || undefined}
    {...rest}
  >
    {#if loading}<Spinner size="sm" label="Working" />{/if}{@render children()}
  </button>
{/if}

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    min-height: var(--size-control);
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-decoration: none;
    white-space: nowrap;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .btn.sm {
    min-height: var(--size-control-sm);
    padding: var(--space-0) var(--space-3);
    border-radius: var(--radius-full);
  }
  .secondary:hover:not(:disabled) {
    background: var(--color-bg-subtle);
    border-color: var(--color-border-strong);
  }
  .primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: transparent;
  }
  .primary:hover:not(:disabled) {
    background: var(--color-accent-hover);
  }
  .danger {
    color: var(--color-danger);
  }
  .danger:hover:not(:disabled) {
    background: var(--color-danger-subtle);
    border-color: var(--color-danger);
  }
  .link {
    min-height: var(--space-0);
    padding: var(--space-0);
    color: var(--color-accent);
    background: transparent;
    border-color: transparent;
  }
  .link:hover:not(:disabled) {
    text-decoration: underline;
  }
  .btn:disabled {
    opacity: var(--opacity-disabled);
    cursor: default;
  }
</style>
