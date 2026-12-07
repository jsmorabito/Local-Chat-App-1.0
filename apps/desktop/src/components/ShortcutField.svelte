<script lang="ts">
  // One global shortcut: a box you can type in, a Record button that takes the next keys you
  // press, and Reset. The parent saves it and says what is saved now.
  import { voicePauseShortcut } from "../lib/backend";
  import { acceleratorFromEvent, clashesWithApp } from "../lib/accelerator";
  import { MODES } from "../lib/modes";

  interface Props {
    id: string;
    label: string;
    /** The shortcut that is saved now. */
    value: string;
    /** What Reset puts back. */
    fallback: string;
    /** Saves a shortcut; the field shows `value` again once this settles, saved or not. */
    onsave: (accelerator: string) => Promise<void>;
  }
  let { id, label, value, fallback, onsave }: Props = $props();

  let text = $state("");
  $effect(() => {
    text = value;
  });

  async function save(accelerator: string) {
    await onsave(accelerator);
    text = value;
  }

  /** Recording: the next shortcut you press becomes this one. */
  let recording = $state(false);
  let recordButton: HTMLButtonElement | undefined = $state(undefined);
  /** Why the last key press wasn't taken while recording. */
  let note = $state<string | null>(null);

  function stopRecording() {
    if (!recording) return;
    recording = false;
    note = null;
    window.removeEventListener("keydown", onRecordKey, true);
    window.removeEventListener("pointerdown", onAway, true);
    window.removeEventListener("blur", stopRecording);
    // Switch the shortcuts back on.
    void voicePauseShortcut(false).catch(() => {});
  }

  function startRecording() {
    recording = true;
    note = null;
    window.addEventListener("keydown", onRecordKey, true);
    window.addEventListener("pointerdown", onAway, true);
    window.addEventListener("blur", stopRecording);
    // A shortcut already set would fire instead of reaching the page, so switch them off meanwhile.
    void voicePauseShortcut(true).catch(() => {});
  }

  $effect(() => stopRecording);

  /** A click anywhere but the Record button gives up recording, so other fields work again. */
  function onAway(event: PointerEvent) {
    if (!recordButton?.contains(event.target as Node)) stopRecording();
  }

  function onRecordKey(event: KeyboardEvent) {
    // Tab moves on, as it does anywhere else.
    if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      stopRecording();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      stopRecording();
      return;
    }
    const accelerator = acceleratorFromEvent(event);
    if (!accelerator) return;
    if (
      clashesWithApp(
        accelerator,
        MODES.map((m) => m.key),
      )
    ) {
      note = "The app uses that one itself. Try another.";
      return;
    }
    stopRecording();
    void save(accelerator);
  }
</script>

<div class="field">
  <label for={id}>{label}</label>
  <div class="record-row">
    <input
      {id}
      type="text"
      bind:value={text}
      onchange={() => void save(text.trim())}
      spellcheck="false"
      autocomplete="off"
    />
    <button
      type="button"
      bind:this={recordButton}
      onclick={() => (recording ? stopRecording() : startRecording())}
    >
      {recording ? "Press the keys…" : "Record"}
    </button>
    {#if text !== fallback}
      <button type="button" aria-label={`Reset ${label}`} onclick={() => void save(fallback)}>
        Reset
      </button>
    {/if}
  </div>
  {#if note}
    <p class="notice warning" role="status">{note}</p>
  {/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    max-width: var(--size-field-max);
    margin-top: var(--space-4);
  }
  .field:first-child {
    margin-top: var(--space-0);
  }
  label {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .record-row {
    display: flex;
    gap: var(--space-2);
  }
  .record-row input {
    flex: 1;
    min-width: var(--space-0);
  }
  .notice {
    margin: var(--space-1) var(--space-0) var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    border-radius: var(--radius-md);
  }
  .notice.warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
</style>
