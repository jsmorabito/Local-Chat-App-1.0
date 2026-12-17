<script lang="ts">
  // Asks the user about one tool call held by Rust's permission gate (task 5.2b). Shows exactly
  // what will happen, as the tool described it in Rust: the summary, every path, the details.
  import type { ApprovalRequest, Remember } from "../lib/backend";

  interface Props {
    request: ApprovalRequest;
    onAnswer: (allow: boolean, reason?: string, remember?: Remember) => void;
  }
  let { request, onAnswer }: Props = $props();

  let denying = $state(false);
  let reason = $state("");
  const verb = { read: "read", write: "change", execute: "run" } as const;
</script>

<div
  class="approval"
  role="alertdialog"
  aria-label="Approve tool call"
  aria-describedby={`summary-${request.invocationId}`}
>
  <p class="title">
    The assistant wants to {verb[request.action.kind]} something:
    <code>{request.tool}</code>
  </p>
  <p class="summary" id={`summary-${request.invocationId}`}>{request.action.summary}</p>
  {#if request.reviewReason}
    <p class="review" aria-label="Reviewer's note">
      Auto asked you: {request.reviewReason}
    </p>
  {/if}
  {#if request.action.targets.length > 0}
    <ul class="targets" aria-label="Files it touches">
      {#each request.action.targets as t, i (i)}
        <li><code>{t.path}</code></li>
      {/each}
    </ul>
  {/if}
  {#if request.action.details}
    <pre class="details" aria-label="Details"><code>{request.action.details}</code></pre>
  {/if}
  {#if denying}
    <form
      class="deny"
      onsubmit={(e) => {
        e.preventDefault();
        onAnswer(false, reason.trim() || undefined);
      }}
    >
      <label>
        <span>Why not? (optional, the assistant sees this)</span>
        <input bind:value={reason} />
      </label>
      <div class="actions">
        <button type="submit" class="danger">Deny</button>
        <button type="button" onclick={() => (denying = false)}>Back</button>
      </div>
    </form>
  {:else}
    <div class="actions">
      <button type="button" class="primary" onclick={() => onAnswer(true)}>Allow</button>
      {#if request.canChat}
        <button
          type="button"
          title="This same command, file or call won't ask again in this chat, until you quit the app."
          onclick={() => onAnswer(true, undefined, "chat")}>Allow for this chat</button
        >
      {/if}
      <button type="button" onclick={() => onAnswer(false)}>Deny</button>
      <button type="button" class="link" onclick={() => (denying = true)}
        >Deny with a reason…</button
      >
    </div>
    {#if request.commandPattern || request.canAlways || request.canNever}
      <div class="actions more">
        {#if request.commandPattern}
          <button
            type="button"
            title="Commands that start like this run without asking, in any chat. Take it back in Settings › Permissions."
            onclick={() => onAnswer(true, undefined, "always")}
            >Always allow <code>{request.commandPattern}</code></button
          >
        {:else if request.canAlways}
          <button
            type="button"
            title="This tool won't ask again in Accept edits. Take it back in Settings › Permissions."
            onclick={() => onAnswer(true, undefined, "always")}
            >Always allow this tool in Accept edits</button
          >
        {/if}
        {#if request.canNever}
          <button
            type="button"
            class="danger"
            title="Turns the tool off, and the assistant is told. Turn it back on in Settings › Permissions."
            onclick={() => onAnswer(false, undefined, "never")}>Never allow this tool</button
          >
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .approval {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-bottom: var(--space-2);
    padding: var(--space-3) var(--space-4);
    background: var(--color-surface);
    border: var(--border-width-strong) solid var(--color-warning);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-md);
  }
  p {
    margin: var(--space-0);
  }
  .title {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .summary {
    font-weight: var(--font-weight-semibold);
  }
  .review {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    font-style: italic;
  }
  code {
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
  }
  .targets {
    margin: var(--space-0);
    padding-left: var(--space-5);
    font-size: var(--font-size-sm);
  }
  .details {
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
    flex-wrap: wrap;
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
  button.danger {
    color: var(--color-danger);
  }
  button.link {
    border: none;
    background: transparent;
    color: var(--color-text-muted);
  }
  .deny {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .deny label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .deny input {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
</style>
