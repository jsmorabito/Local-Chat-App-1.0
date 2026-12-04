<script lang="ts">
  // A run of tool calls folded into one quiet line, like Linear's "Worked for 7 seconds ▸".
  // Opening it lists each call in plain words; each of those opens to its exact input and result.
  import type { ToolPart } from "@local-chat/chat-format";
  import ToolCall from "./ToolCall.svelte";
  import SearxngSetup from "./SearxngSetup.svelte";
  import { getSettings } from "../lib/backend";
  import { needsSearchSetup } from "../lib/searxng";
  import TypingDots from "./TypingDots.svelte";
  import { describeCall, summarize, wasRetried } from "../lib/toolSummary";

  interface Props {
    calls: ToolPart[];
  }
  let { calls }: Props = $props();

  const line = $derived(summarize(calls));

  // A search that failed because SearXNG isn't there: offer to set it up, right here.
  const searchSetup = $derived(calls.some(needsSearchSetup));
  let searxngUrl = $state<string | null>(null);
  $effect(() => {
    if (searchSetup && searxngUrl === null) {
      getSettings()
        .then((r) => (searxngUrl = r.settings.tools.searxngUrl))
        .catch(() => (searxngUrl = ""));
    }
  });
</script>

<details class="tools" class:working={line.working}>
  <summary>
    <!-- Under way: the thinking dots, then what it's doing ("Deleting Apollo…"). -->
    {#if line.working}<TypingDots label={line.text} />{/if}
    <span class="text">{line.text}</span>
    {#if line.problems}<span class="problems">· {line.problems}</span>{/if}
    <svg class="chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
  </summary>
  <div class="calls">
    <!-- By position: some providers reuse call ids from one step to the next. -->
    {#each calls as call, i (i)}
      <ToolCall
        part={call}
        label={describeCall(call, (call.meta.status ?? "pending") === "pending")}
        retried={wasRetried(calls, i)}
      />
    {/each}
  </div>
</details>
{#if searchSetup && searxngUrl !== null}
  <SearxngSetup card url={searxngUrl} />
{/if}

<style>
  .tools {
    margin: var(--space-1) var(--space-0) var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  summary {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    max-width: 100%;
    cursor: pointer;
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:hover .text {
    color: var(--color-text);
  }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .problems {
    flex: none;
    color: var(--color-danger);
  }
  .chevron {
    flex: none;
    width: var(--size-icon-sm);
    height: var(--size-icon-sm);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: transform var(--duration-fast) ease;
  }
  .tools[open] > summary .chevron {
    transform: rotate(90deg);
  }
  .calls {
    margin-top: var(--space-1);
    padding-left: var(--space-3);
    border-left: var(--border-width) solid var(--color-border);
  }
  @media (prefers-reduced-motion: reduce) {
    .chevron {
      transition: none;
    }
  }
</style>
