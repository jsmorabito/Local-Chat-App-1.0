<script lang="ts">
  // The small pill shown while you dictate into a text field in another app: a waveform while
  // you talk, dots while the words are written out, a tick once they are typed. It never takes
  // the keyboard, so the field keeps it.
  import { onMount } from "svelte";
  import { onVoiceLevel, onVoiceState, type VoiceStateEvent } from "../lib/backend";
  import { createScope } from "../lib/scope";

  const BARS = 9;
  let voice = $state<VoiceStateEvent>({ state: "listening", detail: null });
  let levels = $state<number[]>(Array(BARS).fill(0));

  const label = $derived(
    voice.state === "transcribing"
      ? "Transcribing"
      : voice.state === "idle" && voice.detail === "typed"
        ? "Typed"
        : "Listening",
  );

  onMount(() => {
    const scope = createScope();
    scope.keep(
      onVoiceState((event) => {
        // A new recording starts with a flat wave.
        if (event.state === "listening" && voice.state !== "listening") {
          levels = Array(BARS).fill(0);
        }
        voice = event;
      }),
    );
    scope.keep(onVoiceLevel((level) => (levels = [...levels.slice(1), level])));
    return () => scope.dispose();
  });
</script>

<div class="pill" role="status" aria-label={label} data-tauri-drag-region>
  {#if voice.state === "transcribing"}
    <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
  {:else if voice.state === "idle" && voice.detail === "typed"}
    <svg class="tick" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
  {:else}
    <span class="wave" aria-hidden="true">
      {#each levels as level, i (i)}
        <i style:height="calc(var(--size-pill-bar) + {level} * var(--size-pill-bar-max))"></i>
      {/each}
    </span>
  {/if}
</div>

<style>
  .pill {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-full);
    background: var(--color-surface);
    color: var(--color-text);
    cursor: grab;
  }
  /* The pill is one drag handle: its contents let the mouse through to it. */
  .pill > * {
    pointer-events: none;
  }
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
