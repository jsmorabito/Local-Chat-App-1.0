<script lang="ts">
  // A card for an issue the reply just made, like Linear's: identifier, title, status, priority.
  // Clicking opens it in the browser when the task app gave an address.
  import { openLink } from "../lib/backend";
  import { priorityName, stateIcon, type Issue } from "../lib/issues";

  interface Props {
    issue: Issue;
  }
  let { issue }: Props = $props();
</script>

<div class="issue-card">
  <p class="ident">{issue.identifier}</p>
  <p class="title">{issue.title}</p>
  <p class="meta">
    {#if issue.state}
      <span class="status">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- built in stateIcon from fixed shapes; the colour is checked there -->
        {@html stateIcon(issue.state.type, issue.state.color)}{issue.state.name}
      </span>
    {/if}
    <span>{priorityName(issue.priority)}</span>
  </p>
  {#if issue.url}
    <button type="button" class="open" onclick={() => void openLink(issue.url!).catch(() => {})}>
      Open {issue.identifier}
    </button>
  {/if}
</div>

<style>
  .issue-card {
    margin: var(--space-2) var(--space-0);
    padding: var(--space-3);
    font-size: var(--font-size-sm);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  p {
    margin: var(--space-0);
  }
  .ident {
    color: var(--color-text-muted);
  }
  .title {
    margin-top: var(--space-1);
    font-weight: var(--font-weight-semibold);
  }
  .meta {
    display: flex;
    gap: var(--space-4);
    margin-top: var(--space-3);
    padding-top: var(--space-3);
    color: var(--color-text-muted);
    border-top: var(--border-width) solid var(--color-border);
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: var(--size-chip-gap);
    color: var(--color-text);
  }
  .status :global(.issue-icon) {
    width: var(--size-icon-sm);
    height: var(--size-icon-sm);
  }
  .open {
    margin-top: var(--space-3);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    cursor: pointer;
  }
  .open:hover {
    color: var(--color-text);
  }
</style>
