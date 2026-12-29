<script lang="ts">
  // The box at the top of Home: type a question or a task as soon as Home opens, and press Enter.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import { quickAsk } from "../lib/backend";

  let text = $state("");
  let error = $state<string | null>(null);
  let sending = false;
  let input: HTMLInputElement | undefined = $state();

  async function ask(event: SubmitEvent) {
    event.preventDefault();
    const question = text.trim();
    if (!question || sending) return;
    sending = true;
    try {
      await quickAsk(question);
      text = "";
      error = null;
    } catch (e) {
      // What you typed stays, so nothing is lost.
      error = `Couldn't ask: ${String(e)}`;
    } finally {
      sending = false;
    }
  }

  /** The first Escape clears what you typed; with the box empty it closes Home. */
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !text) return;
    event.preventDefault();
    text = "";
  }

  onMount(() => input?.focus());
</script>

<form onsubmit={ask}>
  <Icon name="message-circle" />
  <input
    bind:this={input}
    bind:value={text}
    {onkeydown}
    type="text"
    aria-label="Ask"
    placeholder="Ask a question or give a task…"
    autocomplete="off"
  />
</form>
{#if error}<p class="error" role="alert">{error}</p>{/if}

<style>
  form {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    color: var(--color-text-muted);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
  }
  form:focus-within {
    border-color: var(--color-accent);
  }
  input {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-0);
    font: inherit;
    color: var(--color-text);
    background: none;
    border: none;
    outline: none;
  }
  .error {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
  }
</style>
