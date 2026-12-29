<script lang="ts">
  // The dot that says what a chat is doing, the same wherever chats are listed: pulsing while it
  // works, still once it has finished, and in the warning colour while it waits for you.
  interface Props {
    state: "running" | "finished" | "waiting";
    /** What a screen reader says; without it the dot is skipped, as when the row says it. */
    label?: string | undefined;
  }
  let { state, label }: Props = $props();
</script>

<span
  class="activity-dot {state}"
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}
></span>

<style>
  .activity-dot {
    flex: none;
    width: var(--size-activity-dot);
    height: var(--size-activity-dot);
    background: var(--color-accent);
    border-radius: var(--radius-full);
  }
  .running {
    animation: activity-pulse var(--duration-pulse) ease-in-out infinite;
  }
  .waiting {
    background: var(--color-warning);
  }
  @keyframes activity-pulse {
    0%,
    100% {
      opacity: 0.3;
    }
    50% {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .running {
      animation: none;
    }
  }
</style>
