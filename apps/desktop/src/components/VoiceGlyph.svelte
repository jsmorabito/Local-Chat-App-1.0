<script lang="ts">
  // What the dictation pills draw inside them: a waveform while you talk, dots while the words
  // are written out, a tick once they are typed. Shared by the pill over other apps and the
  // floating note's own pill.
  let {
    kind,
    levels = [],
  }: {
    kind: "listening" | "transcribing" | "typed";
    /** The recent loudness, 0 to 1, one value per bar. */
    levels?: number[];
  } = $props();
</script>

{#if kind === "transcribing"}
  <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
{:else if kind === "typed"}
  <svg class="tick" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
{:else}
  <span class="wave" aria-hidden="true">
    {#each levels as level, i (i)}
      <i style:height="calc(var(--size-pill-bar) + {level} * var(--size-pill-bar-max))"></i>
    {/each}
  </span>
{/if}

<style>
  .wave {
    display: flex;
    gap: var(--space-1);
    align-items: center;
    height: var(--size-pill-bar-max);
  }
  .wave i {
    width: var(--size-pill-bar);
    min-height: var(--size-pill-bar);
    border-radius: var(--radius-full);
    background: var(--color-text);
    transition: height var(--duration-fast);
  }
  .dots {
    display: flex;
    gap: var(--space-1);
  }
  .dots i {
    width: var(--size-pill-bar);
    height: var(--size-pill-bar);
    border-radius: var(--radius-full);
    background: var(--color-text);
    animation: pulse var(--duration-pulse-fast) ease-in-out infinite;
  }
  .dots i:nth-child(2) {
    animation-delay: var(--duration-fast);
  }
  .dots i:nth-child(3) {
    animation-delay: calc(var(--duration-fast) * 2);
  }
  .tick {
    width: var(--size-pill-bar-max);
    height: var(--size-pill-bar-max);
    fill: none;
    stroke: var(--color-text);
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  @keyframes pulse {
    0%,
    100% {
      opacity: 0.3;
    }
    50% {
      opacity: 1;
    }
  }
</style>
