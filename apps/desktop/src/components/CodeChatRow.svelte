<script lang="ts">
  // A Claude Code session in the sidebar's chat list: a code icon tells it from your own chats,
  // and a dot says when it is working or waiting for you.
  import Icon from "./Icon.svelte";
  import type { CodeChatStatus, CodeChatSummary } from "../lib/backend";
  import { href } from "../lib/router";

  interface Props {
    session: CodeChatSummary;
    status?: CodeChatStatus | undefined;
    active: boolean;
    /** The matching words, in search results. */
    snippet?: string | undefined;
  }
  let { session, status, active, snippet }: Props = $props();
</script>

<li>
  <a
    href={href({ name: "code", session: session.id })}
    aria-current={active ? "page" : undefined}
    title={`${session.title}\n${session.folder}`}
  >
    <Icon name="code" size="var(--size-icon-sm)" />
    <span class="words">
      <span class="title">{session.title}</span>
      {#if snippet !== undefined}
        <span class="meta">{session.project}</span>
        {#if snippet}<span class="meta">{snippet}</span>{/if}
      {/if}
    </span>
    {#if status === "busy"}
      <span class="dot busy" role="img" aria-label="Working"></span>
    {:else if status === "waiting"}
      <span class="dot waiting" role="img" aria-label="Waiting for you"></span>
    {/if}
  </a>
</li>

<style>
  li {
    list-style: none;
  }
  a {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  a:hover,
  a:focus-visible {
    color: var(--color-text);
    background: var(--color-surface);
  }
  a[aria-current="page"] {
    color: var(--color-text);
    background: var(--color-border);
  }
  .words {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .title,
  .meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .dot {
    flex: none;
    width: var(--space-2);
    height: var(--space-2);
    border-radius: var(--radius-full);
    background: var(--color-accent);
  }
  .busy {
    animation: pulse var(--duration-pulse) ease-in-out infinite;
  }
  .waiting {
    background: var(--color-warning);
  }
  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .busy {
      animation: none;
    }
  }
</style>
