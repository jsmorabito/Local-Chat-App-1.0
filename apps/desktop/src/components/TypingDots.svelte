<script lang="ts">
  interface Props {
    /** What the assistant is doing, for screen readers; "Thinking" by default. */
    label?: string;
  }
  let { label = "Thinking" }: Props = $props();
</script>

<!-- The usual "someone is typing" indicator: three dots bouncing in turn. -->
<span class="typing" role="status" aria-label={label}>
  <i></i><i></i><i></i>
</span>

<style>
  .typing {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-0);
  }
  i {
    width: var(--space-2);
    height: var(--space-2);
    background: var(--color-text-faint);
    border-radius: var(--radius-full);
    animation: bounce var(--duration-pulse) ease-in-out infinite;
  }
  i:nth-child(2) {
    animation-delay: var(--duration-fast);
  }
  i:nth-child(3) {
    animation-delay: var(--duration-normal);
  }
  @keyframes bounce {
    0%,
    60%,
    100% {
      transform: translateY(0);
      opacity: 0.45;
    }
    30% {
      transform: translateY(calc(var(--space-1) * -1.5));
      opacity: 1;
    }
  }
  /* No motion: three steady dots. */
  @media (prefers-reduced-motion: reduce) {
    i {
      animation: none;
      opacity: 0.7;
    }
  }
</style>
