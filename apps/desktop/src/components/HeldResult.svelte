<script lang="ts">
  // A tool result Auto's prompt-injection screen flagged (task 7.3b). The assistant hasn't seen
  // it; the user decides whether it may.
  import type { HeldResult } from "../lib/heldResults";

  interface Props {
    item: HeldResult;
    onAnswer: (allow: boolean) => void;
  }
  let { item, onAnswer }: Props = $props();
</script>

<div
  class="held"
  role="alertdialog"
  aria-label="Possible prompt injection"
  aria-describedby={`held-${item.id}`}
>
  <p class="title">
    A result from <code>{item.tool}</code> may contain instructions for the assistant. It hasn't seen
    it yet.
  </p>
  <p class="reason" id={`held-${item.id}`}>{item.reason}</p>
  {#if item.signals.length > 0}
    <ul class="signals" aria-label="What was found">
      {#each item.signals as s, i (i)}
        <li><strong>{s.label}:</strong> <code>{s.excerpt}</code></li>
      {/each}
    </ul>
  {/if}
  <pre class="preview" aria-label="The result"><code>{item.preview}</code></pre>
  <p class="hint">Either way, the rest of this reply runs in Manual, so every change asks first.</p>
  <div class="actions">
    <button type="button" class="primary" onclick={() => onAnswer(false)}>Withhold it</button>
    <button type="button" onclick={() => onAnswer(true)}>Pass it to the assistant</button>
  </div>
</div>

<style>
  .held {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-bottom: var(--space-2);
    padding: var(--space-3) var(--space-4);
    background: var(--color-surface);
    border: var(--border-width-strong) solid var(--color-danger);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-md);
  }
  p {
    margin: var(--space-0);
  }
  .title,
  .hint {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .reason {
    font-weight: var(--font-weight-semibold);
  }
  .signals {
    margin: var(--space-0);
    padding-left: var(--space-5);
    font-size: var(--font-size-sm);
  }
  code {
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
  }
  .preview {
    margin: var(--space-0);
    padding: var(--space-2);
    max-height: var(--size-composer-max);
    overflow: auto;
    font-size: var(--font-size-xs);
    color: var(--color-code-text);
    background: var(--color-code-bg);
    border-radius: var(--radius-sm);
    white-space: pre-wrap;
  }
  .actions {
    display: flex;
    gap: var(--space-2);
  }
  button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
</style>
