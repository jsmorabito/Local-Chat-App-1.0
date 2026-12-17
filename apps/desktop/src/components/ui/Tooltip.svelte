<script lang="ts">
  // A short hint that shows when you hover or focus what it wraps. It follows WCAG 1.4.13: Escape
  // hides it, you can move the pointer onto it without it vanishing, and it stays until you leave.
  // For an icon-only button, also give the button its own aria-label: the hint is for sighted
  // users and does not replace it.
  import type { Snippet } from "svelte";

  let { text, children }: { text: string; children: Snippet } = $props();
  const id = `tip-${crypto.randomUUID()}`;
  let hidden = $state(false);
</script>

<span
  class="tip"
  class:hidden
  role="presentation"
  onmouseleave={() => (hidden = false)}
  onfocusout={() => (hidden = false)}
  onkeydown={(e) => {
    if (e.key === "Escape") hidden = true;
  }}
>
  <span class="target" aria-describedby={id}>{@render children()}</span>
  <span class="bubble" role="tooltip" {id}>{text}</span>
</span>

<style>
  .tip {
    position: relative;
    display: inline-flex;
  }
  .target {
    display: inline-flex;
  }
  /* The bubble starts right at the edge of the target, with its gap inside as padding, so the
     pointer can cross from one to the other. */
  .bubble {
    position: absolute;
    bottom: 100%;
    left: calc(50% + var(--space-0));
    z-index: var(--z-popover);
    padding: var(--space-1) var(--space-2);
    margin-bottom: var(--space-1);
    font-size: var(--font-size-xs);
    white-space: nowrap;
    color: var(--color-bg);
    background: var(--color-text);
    border-radius: var(--radius-sm);
    transform: translateX(-50%);
    visibility: hidden;
    opacity: 0;
    transition: opacity var(--duration-fast);
  }
  .bubble::before {
    position: absolute;
    top: 100%;
    right: var(--space-0);
    left: var(--space-0);
    height: var(--space-1);
    content: "";
  }
  .tip:not(.hidden):hover .bubble,
  .tip:not(.hidden):focus-within .bubble {
    visibility: visible;
    opacity: 1;
  }
  @media (prefers-reduced-motion: reduce) {
    .bubble {
      transition: none;
    }
  }
</style>
