<script lang="ts">
  // One `[!tool]` part (chat-format.md §4): name, status, the exact input and the result. In a
  // tool group it's one quiet row in plain words ("Deleted Apollo"), its status said only when
  // something went wrong.
  import type { ToolPart } from "@local-chat/chat-format";

  interface Props {
    part: ToolPart;
    /** What the call did, in plain words; shown as a row of a tool group instead of the name. */
    label?: string;
    /** It failed, but the model tried again and got it right. */
    retried?: boolean;
  }
  let { part, label: plain, retried = false }: Props = $props();

  const status = $derived(part.meta.status ?? "pending");
  const label: Record<string, string> = {
    ok: "done",
    error: "failed",
    denied: "denied",
    blocked: "blocked",
    cancelled: "cancelled",
    pending: "running…",
  };
  const verdict: Record<string, string> = { allow: "allowed", ask: "asked you", deny: "denied" };
  const review = $derived(part.meta.review);
  const input = $derived(
    part.inputText ?? (part.input === undefined ? "" : JSON.stringify(part.input, null, 2)),
  );
</script>

<details class="tool {status}" class:row={plain !== undefined} class:retried>
  <summary>
    {#if plain !== undefined}
      <span class="plain">{plain}</span>
      {#if retried}
        <span class="status text-meta">failed, then retried</span>
      {:else if status !== "ok" && status !== "pending"}
        <span class="status text-meta">{label[status] ?? status}</span>
      {/if}
    {:else}
      <span class="name">{part.name}</span>
      <span class="status text-meta">{label[status] ?? status}</span>
    {/if}
    {#if part.meta.server}<span class="server text-meta">{part.meta.server}</span>{/if}
    {#if review}
      <span class="review {review.decision} text-meta" title={review.reason}
        >Auto reviewer: {verdict[review.decision] ?? review.decision}</span
      >
    {/if}
    {#if part.meta.flagged}
      <span class="flag text-meta" title={part.meta.flagged}
        >{part.meta.withheld ? "withheld" : "flagged"}</span
      >
    {/if}
  </summary>
  <div class="body">
    {#if plain !== undefined}<p class="heading text-eyebrow">Tool: <code>{part.name}</code></p>{/if}
    <p class="heading text-eyebrow">Input</p>
    <pre><code>{input}</code></pre>
    {#if review}
      <p class="reason" aria-label="Reviewer's reason">
        Auto's reviewer {verdict[review.decision] ?? review.decision}: {review.reason}
      </p>
    {/if}
    {#if part.meta.reason && part.meta.reason !== `The reviewer said no: ${review?.reason}`}
      <p class="reason">{part.meta.reason}</p>
    {/if}
    {#if part.meta.flagged}
      <p class="reason" aria-label="Injection screen">
        {part.meta.withheld
          ? "Withheld from the assistant: it may contain instructions for it"
          : "Passed on after a warning"} ({part.meta.flagged})
      </p>
    {/if}
    {#if part.result !== undefined}
      <p class="heading text-eyebrow">Result{part.meta.truncated ? " (cut to 64 KB)" : ""}</p>
      <pre><code>{part.result}</code></pre>
    {/if}
  </div>
</details>

<style>
  .tool {
    margin: var(--space-2) var(--space-0);
    font-size: var(--font-size-sm);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  /* A row in a tool group: no box, just the words. */
  .tool.row {
    margin: var(--space-0);
    border: none;
  }
  .tool.row summary {
    padding: var(--space-1) var(--space-0);
  }
  .tool.row .body {
    padding: var(--space-0) var(--space-0) var(--space-2);
  }
  .tool.row.retried .status {
    color: var(--color-text-faint);
  }
  .plain {
    min-width: var(--space-0);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  summary {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-3);
    cursor: pointer;
  }
  .name {
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
  }
  .status,
  .server,
  .review,
  .flag {
    color: var(--color-text-muted);
  }
  .tool.error .status,
  .tool.blocked .status,
  .tool.denied .status {
    color: var(--color-danger);
  }
  .tool.ok .status {
    color: var(--color-success);
  }
  .review.deny,
  .flag {
    color: var(--color-danger);
  }
  .body {
    padding: var(--space-0) var(--space-3) var(--space-2);
  }
  .heading {
    margin: var(--space-2) var(--space-0) var(--space-1);
    color: var(--color-text-muted);
  }
  .reason {
    margin: var(--space-2) var(--space-0) var(--space-0);
    font-size: var(--font-size-xs);
    color: var(--color-danger);
  }
  pre {
    margin: var(--space-0);
    padding: var(--space-2);
    max-height: var(--size-composer-max);
    overflow: auto;
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    color: var(--color-code-text);
    background: var(--color-code-bg);
    border-radius: var(--radius-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
