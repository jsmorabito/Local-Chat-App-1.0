<script lang="ts">
  import { sendableText, shouldSend } from "../lib/composer";

  interface Props {
    /** Return false (or a promise of false) to keep the text, for example when saving failed. */
    onSend: (text: string) => boolean | void | Promise<boolean | void>;
    disabled?: boolean;
    /** A reply is streaming: the button becomes Stop. */
    busy?: boolean;
    onStop?: () => void;
  }
  let { onSend, disabled = false, busy = false, onStop }: Props = $props();

  let text = $state("");
  let sending = $state(false);
  let canSend = $derived(!disabled && !sending && !busy && sendableText(text) !== null);

  async function send() {
    const value = sendableText(text);
    if (value === null || disabled || sending || busy) return;
    sending = true;
    try {
      const ok = await onSend(value);
      if (ok !== false) text = "";
    } finally {
      sending = false;
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (shouldSend(event)) {
      event.preventDefault();
      send();
    }
  }
</script>

<form
  class="composer"
  onsubmit={(e) => {
    e.preventDefault();
    send();
  }}
>
  <textarea
    bind:value={text}
    {onkeydown}
    rows="1"
    placeholder="Message"
    aria-label="Message"
    {disabled}></textarea>
  {#if busy && onStop}
    <button type="button" class="stop" onclick={onStop}>Stop</button>
  {:else}
    <button type="submit" disabled={!canSend}>Send</button>
  {/if}
</form>

<style>
  .composer {
    display: flex;
    align-items: flex-end;
    gap: var(--space-2);
    padding: var(--space-2);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-sm);
  }
  .composer:focus-within {
    border-color: var(--color-focus-ring);
  }
  textarea {
    flex: 1;
    resize: none;
    field-sizing: content;
    min-height: var(--size-control);
    max-height: var(--size-composer-max);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    line-height: var(--line-height-normal);
    color: var(--color-text);
    background: transparent;
    border: none;
    outline: none;
  }
  button {
    padding: var(--space-1) var(--space-4);
    min-height: var(--size-control);
    font: inherit;
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button.stop {
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border-strong);
  }
  button:disabled {
    background: var(--color-border-strong);
    cursor: default;
  }
</style>
