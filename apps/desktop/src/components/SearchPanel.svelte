<script lang="ts">
  import {
    CHATS_CHANGED,
    onChatFileChanged,
    searchChats,
    searchCodeChats,
    type CodeChatHit,
    type SearchHit,
  } from "../lib/backend";
  import CodeChatRow from "./CodeChatRow.svelte";
  import { codeChats } from "../lib/codeChats.svelte";
  import { href } from "../lib/router";
  import {
    EMPTY_SEARCH,
    formatDay,
    highlight,
    isActive,
    toQuery,
    type ProjectOption,
    type SearchState,
  } from "../lib/searchView";

  interface Props {
    libraries: { id: string; label: string }[];
    projects: ProjectOption[];
    activeKey?: string | undefined;
    /** Searching or filtering: the sidebar hides its normal list. */
    onActiveChange: (active: boolean) => void;
    /** Code chats are on, so they are searched too. */
    code?: boolean;
    activeCode?: string | undefined;
  }
  let {
    libraries,
    projects,
    activeKey,
    onActiveChange,
    code = false,
    activeCode,
  }: Props = $props();

  let form = $state<SearchState>({ ...EMPTY_SEARCH });
  let showFilters = $state(false);
  let hits = $state<SearchHit[]>([]);
  let total = $state(0);
  let searching = $state(false);
  let error = $state<string | null>(null);
  const active = $derived(isActive(form));
  const labelOf = (id: string) => libraries.find((l) => l.id === id)?.label ?? id;

  // Code chats have no library, project or date to filter by, so a filter leaves them out.
  const words = $derived(
    code && !form.libraryId && !form.projectId && !form.from && !form.to
      ? form.text.trim().toLowerCase()
      : "",
  );
  /** Reading what was said takes longer than matching titles, so it waits for three letters. */
  const DEEP_FROM = 3;
  let said = $state<{ words: string; hits: CodeChatHit[] }>({ words: "", hits: [] });
  let reading = $state(false);
  $effect(() => {
    const query = words;
    reading = query.length >= DEEP_FROM;
    if (!reading) return;
    let live = true;
    const timer = setTimeout(() => {
      searchCodeChats(query)
        .then((hits) => {
          if (live) said = { words: query, hits };
        })
        .catch((e) => {
          if (live) error = String(e);
        })
        .finally(() => {
          if (live) reading = false;
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  });
  const codeResults = $derived.by(() => {
    if (!words) return [];
    const all = words.split(/\s+/);
    const snippets = new Map(said.words === words ? said.hits.map((h) => [h.id, h.snippet]) : []);
    return codeChats.sessions.flatMap((session) => {
      const about = `${session.title} ${session.project} ${session.branch ?? ""}`.toLowerCase();
      const snippet = snippets.get(session.id);
      return snippet !== undefined || all.every((w) => about.includes(w))
        ? [{ session, snippet: snippet ?? "" }]
        : [];
    });
  });
  const CODE_RESULTS = 50;

  let run = 0;
  async function search() {
    const mine = ++run;
    if (!isActive(form)) {
      hits = [];
      total = 0;
      return;
    }
    searching = true;
    try {
      const results = await searchChats(toQuery($state.snapshot(form) as SearchState, projects));
      if (mine !== run) return; // a newer search has started
      hits = results.hits;
      total = results.total;
      error = null;
    } catch (e) {
      if (mine === run) error = String(e);
    } finally {
      if (mine === run) searching = false;
    }
  }

  // Search as you type (debounced), and when a filter changes.
  $effect(() => {
    void JSON.stringify(form);
    onActiveChange(active);
    const timer = setTimeout(search, 200);
    return () => clearTimeout(timer);
  });

  // Chats changed (here or in Obsidian): refresh the results while they're showing.
  $effect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(search, 300);
    };
    window.addEventListener(CHATS_CHANGED, later);
    let stop: (() => void) | undefined;
    let cancelled = false;
    void onChatFileChanged(later).then((unlisten) => {
      if (cancelled) unlisten();
      else stop = unlisten;
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stop?.();
      window.removeEventListener(CHATS_CHANGED, later);
    };
  });

  function clear() {
    form = { ...EMPTY_SEARCH };
    showFilters = false;
  }
</script>

<div class="search" role="search">
  <div class="box">
    <input
      type="search"
      aria-label="Search chats"
      placeholder="Search chats"
      bind:value={form.text}
      onkeydown={(e) => e.key === "Escape" && clear()}
    />
    <button
      type="button"
      class="filters-toggle"
      aria-expanded={showFilters}
      aria-controls="search-filters"
      onclick={() => (showFilters = !showFilters)}>Filters</button
    >
  </div>
  {#if showFilters}
    <div class="filters" id="search-filters">
      <label>
        <span>Library</span>
        <select bind:value={form.libraryId}>
          <option value="">All libraries</option>
          {#each libraries as lib (lib.id)}
            <option value={lib.id}>{lib.label}</option>
          {/each}
        </select>
      </label>
      {#if projects.length > 0}
        <label>
          <span>Project</span>
          <select bind:value={form.projectId}>
            <option value="">All projects</option>
            {#each projects as p (p.key)}
              <option value={p.key}>{p.label}</option>
            {/each}
          </select>
        </label>
      {/if}
      <label>
        <span>From</span>
        <input type="date" bind:value={form.from} />
      </label>
      <label>
        <span>To</span>
        <input type="date" bind:value={form.to} />
      </label>
    </div>
  {/if}

  {#if active}
    <div class="results" aria-live="polite">
      {#if error}
        <p class="error" role="alert">{error}</p>
      {/if}
      <p class="count">
        {#if searching && hits.length === 0}
          Searching…
        {:else if total === 0}
          No chats match.
        {:else}
          {total === 1 ? "1 chat" : `${total} chats`}{total > hits.length
            ? `, showing ${hits.length}`
            : ""}
        {/if}
        <button type="button" class="clear" onclick={clear}>Clear</button>
      </p>
      <ul aria-label="Search results">
        {#each hits as hit (hit.libraryId + "/" + hit.path)}
          {@const key = `${hit.libraryId}/${hit.path}`}
          <li>
            <a
              href={href({ name: "chat", chatId: key })}
              aria-current={activeKey === key ? "page" : undefined}
              title={hit.path}
            >
              <span class="title">{hit.title || hit.path}</span>
              <span class="meta">
                <span>{labelOf(hit.libraryId)}</span>
                {#if hit.updatedMs}<span>{formatDay(hit.updatedMs)}</span>{/if}
              </span>
              {#if hit.snippet}
                <span class="snippet">
                  {#each highlight(hit.snippet, form.text) as piece, i (i)}
                    {#if piece.match}<mark>{piece.text}</mark>{:else}{piece.text}{/if}
                  {/each}
                </span>
              {/if}
            </a>
          </li>
        {/each}
      </ul>
      {#if words}
        <p class="count">
          {#if codeResults.length === 0}
            {reading ? "Searching code chats…" : "No code chats match."}
          {:else}
            {codeResults.length === 1
              ? "1 code chat"
              : `${codeResults.length} code chats`}{codeResults.length > CODE_RESULTS
              ? `, showing ${CODE_RESULTS}`
              : ""}{reading ? ", still searching…" : ""}
          {/if}
        </p>
        <ul aria-label="Code chat results">
          {#each codeResults.slice(0, CODE_RESULTS) as result (result.session.id)}
            <CodeChatRow
              session={result.session}
              snippet={result.snippet}
              status={codeChats.status[result.session.id]}
              active={activeCode === result.session.id}
            />
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>

<style>
  .search {
    padding: var(--space-0) var(--space-4) var(--space-2);
  }
  .box {
    display: flex;
    gap: var(--space-2);
  }
  input,
  select {
    min-width: var(--space-0);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .box input {
    flex: 1;
  }
  button {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    background: transparent;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .filters {
    display: grid;
    gap: var(--space-2);
    margin-top: var(--space-2);
  }
  .filters label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .results {
    margin-top: var(--space-2);
  }
  .count {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: var(--space-0) var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .clear {
    border: none;
  }
  .error {
    font-size: var(--font-size-xs);
    color: var(--color-danger);
  }
  ul {
    list-style: none;
    margin: var(--space-0);
    padding: var(--space-0);
  }
  a {
    display: block;
    padding: var(--space-2);
    border-radius: var(--radius-md);
    color: var(--color-text);
    text-decoration: none;
  }
  a:hover {
    background: var(--color-surface);
  }
  a[aria-current="page"] {
    background: var(--color-accent-subtle);
  }
  .title {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--font-size-sm);
  }
  .meta {
    display: flex;
    gap: var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .snippet {
    display: block;
    margin-top: var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  mark {
    color: var(--color-text);
    background: var(--color-selection);
    border-radius: var(--radius-sm);
  }
</style>
