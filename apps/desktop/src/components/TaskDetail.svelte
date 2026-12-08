<script module lang="ts">
  import type { IntegrationIcon as IconName } from "../lib/integrations";

  /** What the detail page shows of one task, and what it may change. */
  export interface DetailView {
    key: string;
    title: string;
    notes: string;
    due: Date | null;
    /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
    priority: number;
    /** Where it comes from, in one line (`Linear · PRO-268 · Product`). */
    meta: string;
    icon: IconName;
    site?: string;
    /** Which fields the app lets you change. */
    editable: { title: boolean; notes: boolean; due: boolean; priority: boolean };
    open?: { label: string; run: () => void };
    /** Addresses it links to; given only for items that can have links. */
    links?: string[];
    /** Tasks from your apps that could be linked, to pick from instead of pasting an address. */
    linkChoices?: { label: string; url: string }[];
    /** Saves only the fields that changed. Throws with the reason if the app refuses. */
    save: (changes: {
      title?: string;
      notes?: string;
      due?: Date | null;
      priority?: number;
      links?: string[];
    }) => Promise<void>;
  }
</script>

<script lang="ts">
  // A task's own page inside the Tasks view: its title, details, due date and priority, with what
  // its app lets you change editable.
  import { onDestroy, untrack } from "svelte";
  import { ymd } from "../lib/agenda";
  import { priorityName } from "../lib/issues";
  import { openLink } from "../lib/backend";
  import { cleanLink, describeLink } from "../lib/links";
  import IntegrationIcon from "./IntegrationIcon.svelte";

  let { view, onBack }: { view: DetailView; onBack: () => void } = $props();

  // The page leaves a null `view` behind when it closes; saves that finish later use this one.
  const v = untrack(() => view);

  // The page edits a copy and saves it by itself a moment after you stop typing, and when you
  // leave. What was last saved is kept, so only what changed is sent.
  let saved = $state(
    untrack(() => ({
      title: v.title,
      notes: v.notes.trim(),
      due: v.due ? ymd(v.due) : "",
      priority: v.priority,
    })),
  );
  let title = $state(untrack(() => v.title));
  let notes = $state(untrack(() => v.notes));
  let due = $state(untrack(() => (v.due ? ymd(v.due) : "")));
  let priority = $state(untrack(() => v.priority));
  let links = $state<string[]>(untrack(() => [...(v.links ?? [])]));
  let linkText = $state("");
  let linkError = $state<string | null>(null);
  let error = $state<string | null>(null);
  /** Saves run one after another, so a later one never overtakes an earlier one. */
  let queue: Promise<unknown> = Promise.resolve();
  /** The edit that last failed, so it isn't tried again until something changes. */
  let failed = "";

  const canEdit = $derived(Object.values(v.editable).some(Boolean));

  /** What differs from what was saved. An empty title is not saved. */
  function changes(): Parameters<DetailView["save"]>[0] {
    const c: Parameters<DetailView["save"]>[0] = {};
    if (v.editable.title && title.trim() && title.trim() !== saved.title) {
      c.title = title.trim();
    }
    if (v.editable.notes && notes.trim() !== saved.notes) c.notes = notes.trim();
    if (v.editable.due && due !== saved.due) {
      const [y, m, d] = due.split("-").map(Number);
      c.due = y && m && d ? new Date(y, m - 1, d) : null;
    }
    if (v.editable.priority && priority !== saved.priority) c.priority = priority;
    return c;
  }

  /** Saves what changed; resolves when it is done. */
  function flush(): Promise<void> {
    const run = async () => {
      const c = changes();
      if (Object.keys(c).length === 0) return;
      const sig = JSON.stringify(c);
      if (sig === failed) return;
      error = null;
      try {
        // Links go with it so a later save never puts back an older list.
        await v.save(v.links ? { ...c, links } : c);
        failed = "";
        saved = {
          title: c.title ?? saved.title,
          notes: c.notes ?? saved.notes,
          due: c.due !== undefined ? (c.due ? ymd(c.due) : "") : saved.due,
          priority: c.priority ?? saved.priority,
        };
      } catch (e) {
        failed = sig;
        error = e instanceof Error ? e.message : String(e);
      }
    };
    queue = queue.then(run, run);
    return queue as Promise<void>;
  }

  // A moment after the last edit, it is saved.
  $effect(() => {
    void [title, notes, due, priority];
    const timer = setTimeout(() => void flush(), 700);
    return () => clearTimeout(timer);
  });

  /** Links save as soon as they change; they go back if the save fails. */
  async function setLinks(next: string[]) {
    const before = links;
    links = next;
    linkError = null;
    queue = queue.then(async () => {
      try {
        await v.save({ links: next });
      } catch (e) {
        links = before;
        linkError = e instanceof Error ? e.message : String(e);
      }
    });
    await queue;
  }

  function addLink(value: string) {
    const url = cleanLink(value);
    if (!url) {
      linkError = "That isn't a web address.";
      return;
    }
    linkText = "";
    if (!links.includes(url)) void setLinks([...links, url]);
  }

  /** Saves anything waiting, then goes back; stays if the save failed, so the error is seen. */
  let warned = false;
  async function leave() {
    await flush();
    // A second try leaves anyway, dropping the edit that couldn't be saved.
    if (!error || warned) onBack();
    warned = true;
  }

  // Closing the page by other means (another tab) still saves what is waiting.
  onDestroy(() => void flush());
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") void leave();
  }}
/>

<form class="detail" onsubmit={(e) => e.preventDefault()}>
  <button type="button" class="back" onclick={() => void leave()}>‹ Tasks</button>
  <p class="meta">
    <IntegrationIcon small icon={view.icon} site={view.site} />
    {view.meta}
  </p>
  {#if view.editable.title}
    <input class="title" type="text" aria-label="Title" autocomplete="off" bind:value={title} />
  {:else}
    <h2 class="title">{view.title}</h2>
  {/if}
  {#if view.editable.notes}
    <textarea
      class="notes"
      aria-label="Details"
      placeholder="Add details"
      rows="7"
      bind:value={notes}></textarea>
  {:else if view.notes}
    <p class="notes read">{view.notes}</p>
  {/if}
  {#if view.editable.due || view.editable.priority}
    <div class="fields">
      {#if view.editable.due}
        <label>
          Due date
          <span class="row">
            <input type="date" bind:value={due} />
            {#if due}
              <button type="button" class="clear" onclick={() => (due = "")}>Clear</button>
            {/if}
          </span>
        </label>
      {/if}
      {#if view.editable.priority}
        <label>
          Priority
          <select bind:value={priority}>
            {#each [0, 1, 2, 3, 4] as p (p)}
              <option value={p}>{priorityName(p)}</option>
            {/each}
          </select>
        </label>
      {/if}
    </div>
  {/if}
  {#if view.links}
    <div class="links">
      <h3>Links</h3>
      <ul>
        {#each links as url (url)}
          {@const info = describeLink(url)}
          <li>
            <button type="button" class="link" title={url} onclick={() => void openLink(url)}>
              <IntegrationIcon small icon="plug" site={url} />
              <span class="label">{info.label}</span>
              {#if info.app}<span class="app">{info.app}</span>{/if}
            </button>
            <button
              type="button"
              class="clear"
              aria-label={`Remove link ${info.label}`}
              onclick={() => void setLinks(links.filter((l) => l !== url))}>Remove</button
            >
          </li>
        {/each}
      </ul>
      <div class="row">
        <input
          class="link-input"
          type="text"
          aria-label="Link address"
          placeholder="Paste a link to a website, Linear or GitHub issue"
          autocomplete="off"
          bind:value={linkText}
          onkeydown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addLink(linkText);
            }
          }}
        />
        <button
          type="button"
          class="secondary"
          disabled={!linkText.trim()}
          onclick={() => addLink(linkText)}>Add link</button
        >
      </div>
      {#if view.linkChoices && view.linkChoices.length > 0}
        <select
          aria-label="Link a task"
          onchange={(e) => {
            addLink(e.currentTarget.value);
            e.currentTarget.value = "";
          }}
        >
          <option value="">Link a task from your apps…</option>
          {#each view.linkChoices as choice (choice.url)}
            <option value={choice.url}>{choice.label}</option>
          {/each}
        </select>
      {/if}
      {#if linkError}<p class="error" role="alert">{linkError}</p>{/if}
    </div>
  {/if}
  {#if !canEdit}
    <p class="hint">
      This can only be changed in {view.open
        ? view.open.label.replace(/^Open in /, "")
        : "its app"}.
    </p>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="actions">
    {#if view.open}
      <button type="button" class="secondary" onclick={view.open.run}>{view.open.label}</button>
    {/if}
  </div>
</form>

<style>
  .detail {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-3);
    min-height: var(--space-0);
    padding: var(--space-0) var(--space-4) var(--space-4);
    overflow-y: auto;
  }
  .back {
    align-self: flex-start;
    padding: var(--space-0);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    background: none;
    border: none;
    cursor: pointer;
  }
  .back:hover {
    color: var(--color-text);
  }
  .meta {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-0);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .title {
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text);
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-glass);
  }
  h2.title {
    padding: var(--space-0);
    background: none;
    backdrop-filter: none;
    border: none;
    box-shadow: none;
  }
  .notes {
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    resize: vertical;
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-glass);
  }
  .notes.read {
    margin: var(--space-0);
    padding: var(--space-0);
    white-space: pre-wrap;
    background: none;
    border: none;
    backdrop-filter: none;
    box-shadow: none;
  }
  .links {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .links h3 {
    margin: var(--space-0);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-muted);
  }
  .links ul {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .links li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .link {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: var(--space-0);
    padding: var(--space-0);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: none;
    border: none;
    cursor: pointer;
  }
  .link:hover .label {
    text-decoration: underline;
  }
  .link .app {
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .link-input,
  .links select {
    flex: 1;
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-glass);
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4);
  }
  .fields label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .fields input,
  .fields select {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-glass);
  }
  .clear {
    padding: var(--space-0);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
    background: none;
    border: none;
    cursor: pointer;
  }
  .clear:hover {
    color: var(--color-danger);
  }
  .hint {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .error {
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin-top: auto;
  }
  .secondary {
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    cursor: pointer;
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-glass);
  }
</style>
