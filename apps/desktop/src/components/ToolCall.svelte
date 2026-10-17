<script lang="ts">
  // One `[!tool]` part (chat-format.md §4): name, status, the exact input and the result.
  import type { ToolPart } from "@local-chat/chat-format";

  interface Props {
    part: ToolPart;
  }
  let { part }: Props = $props();

  const status = $derived(part.meta.status ?? "pending");
  const label: Record<string, string> = {
    ok: "done",
    error: "failed",
    denied: "denied",
    blocked: "blocked",
    cancelled: "cancelled",
    pending: "running…",
  };
  const input = $derived(
    part.inputText ?? (part.input === undefined ? "" : JSON.stringify(part.input, null, 2)),
  );
</script>

<details class="tool {status}">
  <summary>
    <span class="name">{part.name}</span>
    <span class="status">{label[status] ?? status}</span>
    {#if part.meta.server}<span class="server">{part.meta.server}</span>{/if}
  </summary>
  <div class="body">
    <p class="heading">Input</p>
    <pre><code>{input}</code></pre>
    {#if part.meta.reason}
      <p class="reason">{part.meta.reason}</p>
    {/if}
    {#if part.result !== undefined}
      <p class="heading">Result{part.meta.truncated ? " (cut to 64 KB)" : ""}</p>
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
  .server {
    font-size: var(--font-size-xs);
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
  .body {
    padding: var(--space-0) var(--space-3) var(--space-2);
  }
  .heading {
    margin: var(--space-2) var(--space-0) var(--space-1);
    font-size: var(--font-size-xs);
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
