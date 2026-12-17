<script lang="ts">
  // A few choices side by side, one picked at a time: for a setting with two to four short options.
  // Arrow keys move between them.
  let {
    value = $bindable(""),
    options,
    label,
    onchange,
  }: {
    value?: string;
    options: { value: string; label: string }[];
    label: string;
    onchange?: (value: string) => void;
  } = $props();

  function pick(v: string) {
    value = v;
    onchange?.(v);
  }

  function onkey(e: KeyboardEvent) {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.value === value);
    const next = options[(i + step + options.length) % options.length]!;
    pick(next.value);
    const buttons = (e.currentTarget as HTMLElement).querySelectorAll("button");
    (buttons[options.indexOf(next)] as HTMLElement | undefined)?.focus();
  }
</script>

<div class="segments" role="radiogroup" aria-label={label} onkeydown={onkey} tabindex="-1">
  {#each options as o (o.value)}
    <button
      type="button"
      role="radio"
      aria-checked={value === o.value}
      tabindex={value === o.value ? 0 : -1}
      class:on={value === o.value}
      onclick={() => pick(o.value)}>{o.label}</button
    >
  {/each}
</div>

<style>
  .segments {
    display: inline-flex;
    padding: var(--space-1);
    gap: var(--space-1);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
  }
  button {
    min-height: var(--size-control-sm);
    padding: var(--space-0) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  button:hover:not(.on) {
    color: var(--color-text);
  }
  button.on {
    color: var(--color-text);
    background: var(--color-surface);
    box-shadow: var(--shadow-sm);
  }
</style>
