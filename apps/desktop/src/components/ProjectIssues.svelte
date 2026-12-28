<script lang="ts">
  import Button from "./ui/Button.svelte";
  import Notice from "./ui/Notice.svelte";
  import Spinner from "./ui/Spinner.svelte";
  import { openLink } from "../lib/backend";
  import {
    ISSUE_STATES,
    loadProjectIssues,
    type Issue,
    type IssueLink,
  } from "../lib/projectIssues";

  let { links }: { links: IssueLink[] } = $props();

  let issues = $state<Issue[]>([]);
  let errors = $state<string[]>([]);
  let cut = $state<string[]>([]);
  let loading = $state(true);
  let turn = $state(0);

  // What is asked for, as text, so a new list with the same links doesn't ask again.
  const asked = $derived(JSON.stringify(links));
  $effect(() => {
    void turn;
    const wanted = JSON.parse(asked) as IssueLink[];
    let gone = false;
    loading = true;
    void loadProjectIssues(wanted).then((found) => {
      if (gone) return;
      issues = found.issues;
      errors = found.errors;
      cut = found.cut;
      loading = false;
    });
    return () => (gone = true);
  });

  const groups = $derived(
    ISSUE_STATES.map((s) => ({
      ...s,
      issues: issues.filter((i) => i.state === s.id),
    })).filter((g) => g.issues.length > 0),
  );
  const PRIORITIES: Record<number, string> = { 1: "Urgent", 2: "High", 3: "Medium", 4: "Low" };
  const day = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
</script>

<div class="issues">
  <div class="head">
    <h2>Open issues</h2>
    <Button size="sm" disabled={loading} onclick={() => turn++}>Refresh</Button>
  </div>
  {#each errors as error (error)}
    <Notice tone="warning">Couldn't read issues from {error}</Notice>
  {/each}
  {#if cut.length > 0}
    <p class="hint">There are more in {cut.join(" and ")} than are listed here.</p>
  {/if}
  {#if loading && issues.length === 0}
    <Spinner />
  {:else if groups.length === 0 && errors.length === 0}
    <p class="hint">No open issues.</p>
  {/if}
  {#each groups as g (g.id)}
    <section aria-label={g.label}>
      <h3>{g.label} <span>{g.issues.length}</span></h3>
      <ul>
        {#each g.issues as i (i.key)}
          <li>
            <span class="id">{i.identifier}</span>
            {#if i.url}
              <button type="button" class="title" onclick={() => void openLink(i.url)}>
                {i.title}
              </button>
            {:else}
              <span class="title">{i.title}</span>
            {/if}
            {#if PRIORITIES[i.priority]}<span class="fact">{PRIORITIES[i.priority]}</span>{/if}
            {#if i.due}<span class="fact">Due {day(i.due)}</span>{/if}
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</div>

<style>
  .issues {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  h2,
  h3 {
    margin: var(--space-0);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
  }
  h3 {
    padding: var(--space-2) var(--space-3);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  h3 span,
  .id,
  .fact,
  .hint {
    color: var(--color-text-muted);
    font-weight: var(--font-weight-regular);
  }
  ul {
    list-style: none;
    margin: var(--space-1) var(--space-0) var(--space-0);
    padding: var(--space-0);
  }
  li {
    display: flex;
    align-items: baseline;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
  }
  .id,
  .fact {
    flex: none;
    font-size: var(--font-size-xs);
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
    text-align: left;
    color: var(--color-text);
    font-size: var(--font-size-sm);
  }
  button.title {
    padding: var(--space-0);
    font-family: inherit;
    background: none;
    border: none;
    cursor: pointer;
  }
  button.title:hover {
    color: var(--color-accent);
  }
</style>
