<script lang="ts">
  // A row that opens a page: an optional icon, a name and a line under it, then a status or value
  // and an arrow at the right. For lists inside a SettingsCard, like the integrations.
  import type { Snippet } from "svelte";

  let {
    href,
    title,
    description,
    status,
    value,
    icon,
  }: {
    href: string;
    title: string;
    description?: string;
    /** A dot and a word: "on" is green, "attention" is red, "off" is grey. */
    status?: { tone: "on" | "attention" | "off"; text: string };
    /** A plain value at the right, such as "11 types". */
    value?: string;
    icon?: Snippet;
  } = $props();
</script>

<a class="row" {href}>
  {#if icon}<span class="icon">{@render icon()}</span>{/if}
  <span class="text">
    <span class="title">{title}</span>
    {#if description}<span class="description">{description}</span>{/if}
  </span>
  {#if status}
    <span class="status {status.tone}"
      ><span class="dot" aria-hidden="true"></span>{status.text}</span
    >
  {:else if value}
    <span class="value">{value}</span>
  {/if}
  <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
</a>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    color: inherit;
    text-decoration: none;
  }
  .row:hover {
    background: var(--color-bg-subtle);
  }
  .icon {
    display: inline-flex;
    flex-shrink: 0;
  }
  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: var(--space-0);
  }
  .title {
    font-weight: var(--font-weight-medium);
  }
  .description {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .status,
  .value {
    flex-shrink: 0;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }
  .dot {
    width: var(--space-2);
    height: var(--space-2);
    background: var(--color-border-strong);
    border-radius: var(--radius-full);
  }
  .on .dot {
    background: var(--color-success);
  }
  .attention {
    color: var(--color-danger);
  }
  .attention .dot {
    background: var(--color-danger);
  }
  .chevron {
    flex-shrink: 0;
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: var(--color-text-muted);
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
