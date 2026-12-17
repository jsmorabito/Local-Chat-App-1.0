<script lang="ts">
  // The small pill shown while you dictate into a text field in another app: a waveform while
  // you talk, dots while the words are written out, a tick once they are typed. It never takes
  // the keyboard, so the field keeps it.
  import { onMount } from "svelte";
  import { onVoiceLevel, onVoiceState, type VoiceStateEvent } from "../lib/backend";
  import { createScope } from "../lib/scope";
  import VoiceGlyph from "./VoiceGlyph.svelte";

  const BARS = 9;
  let voice = $state<VoiceStateEvent>({ state: "listening", detail: null });
  let levels = $state<number[]>(Array(BARS).fill(0));

  const kind = $derived<"listening" | "transcribing" | "typed">(
    voice.state === "transcribing"
      ? "transcribing"
      : voice.state === "idle" && voice.detail === "typed"
        ? "typed"
        : "listening",
  );
  const label = $derived(
    { listening: "Listening", transcribing: "Transcribing", typed: "Typed" }[kind],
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
  <VoiceGlyph {kind} {levels} />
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
  .pill :global(*) {
    pointer-events: none;
  }
</style>
