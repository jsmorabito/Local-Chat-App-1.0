<script lang="ts">
  // The floating window's note list: a card under the title bar with a search box, the notes
  // that match, and, for a name nothing matches, a row to create it in each allowed vault.
  // The highlight follows the arrow keys while the cursor stays in the search box; Enter opens
  // the highlighted row.
  import { onMount } from "svelte";
  import type { Vault } from "../lib/backend";

  export interface PickerNote {
    rootId: string;
    path: string;
    vault: string;
  }

  interface Props {
    /** Every note in the allowed vaults. */
    notes: PickerNote[];
    /** The note being edited; null for the floating note. */
    current: PickerNote | null;
    /** The allowed vaults, where a new note can be made. */
    vaults: Vault[];
    /** Why the last create failed. */
    error: string | null;
    onchoose: (note: PickerNote | null) => void;
    oncreate: (vault: Vault, name: string) => void;
  }
  let { notes, current, vaults, error, onchoose, oncreate }: Props = $props();

  /** The most notes listed at once; searching narrows them. */
  const MAX_SHOWN = 60;
  const FLOATING = "Floating note";

  type Row =
    | { kind: "floating"; key: string }
    | { kind: "note"; key: string; note: PickerNote }
    | { kind: "create"; key: string; vault: Vault };

  let query = $state("");
  let active = $state(0);
  let input: HTMLInputElement | undefined = $state(undefined);
  let list: HTMLUListElement | undefined = $state(undefined);

  const name = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/i, "");
  const folder = (path: string) => path.split("/").slice(0, -1).join("/");
  const wanted = $derived(query.trim().toLowerCase());
  const newName = $derived(query.trim());

  const found = $derived(
    notes.filter((n) => `${n.vault} ${n.path}`.toLowerCase().includes(wanted)).slice(0, MAX_SHOWN),
  );
  /** The vaults that don't already have a note with that name. */
  const createIn = $derived(
    newName
      ? vaults.filter(
          (v) =>
            !notes.some(
              (n) =>
                n.rootId === v.rootId &&
                name(n.path).toLowerCase() === newName.replace(/\.md$/i, "").toLowerCase(),
            ),
        )
      : [],
  );
  const showFloating = $derived(FLOATING.toLowerCase().includes(wanted));
  const rows = $derived<Row[]>([
    ...(showFloating ? [{ kind: "floating" as const, key: "floating" }] : []),
    ...found.map((note) => ({ kind: "note" as const, key: `${note.rootId}/${note.path}`, note })),
    ...createIn.map((vault) => ({ kind: "create" as const, key: `new:${vault.id}`, vault })),
  ]);
  // Typing can shrink the list under the highlighted row.
  const at = $derived(Math.min(active, Math.max(rows.length - 1, 0)));

  const isCurrent = (note: PickerNote) =>
    current?.rootId === note.rootId && current.path === note.path;

  function pick(row: Row | undefined) {
    if (!row) return;
    if (row.kind === "floating") onchoose(null);
    else if (row.kind === "note") onchoose(row.note);
    else oncreate(row.vault, newName);
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      active = (at + step + rows.length) % rows.length;
      queueMicrotask(() =>
        list?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }),
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(rows[at]);
    }
  }

  const where = (vault: Vault) =>
    vault.newNoteFolder ? `${vault.name} · ${vault.newNoteFolder}` : vault.name;

  onMount(() => input?.focus());
</script>

{#snippet row(r: Row, n: number)}
  <li role="presentation">
    <button
      type="button"
      role="option"
      aria-selected={n === at}
      class:active={n === at}
      tabindex="-1"
      onpointermove={() => (active = n)}
      onclick={() => pick(r)}
    >
      {#if r.kind === "floating"}
        <span class="t">{FLOATING}</span>
        <span class="sub">
          {#if current === null}<span class="dot" aria-hidden="true"></span>Current ·{/if}
          Your scratch note
        </span>
      {:else if r.kind === "note"}
        <span class="t">{name(r.note.path)}</span>
        <span class="sub">
          {#if isCurrent(r.note)}<span class="dot" aria-hidden="true"></span>Current ·{/if}
          {r.note.vault}{folder(r.note.path) ? ` · ${folder(r.note.path)}` : ""}
        </span>
      {:else}
        <span class="t">Create “{newName}”</span>
        <span class="sub">{where(r.vault)}</span>
      {/if}
    </button>
  </li>
{/snippet}

<div class="drop">
  <input
    bind:this={input}
    bind:value={query}
    oninput={() => (active = 0)}
    {onkeydown}
    type="search"
    placeholder="Search notes"
    aria-label="Search notes"
    autocomplete="off"
    spellcheck="false"
  />
  <ul bind:this={list} role="listbox" aria-label="Notes">
    {#if showFloating || found.length > 0}
      <li class="heading" role="presentation">Notes</li>
    {/if}
    {#each rows as r, n (r.key)}
      {#if r.kind === "create" && !(rows[n - 1]?.kind === "create")}
        <li class="heading" role="presentation">Create</li>
      {/if}
      {@render row(r, n)}
    {/each}
    {#if rows.length === 0}
      <li class="none" role="presentation">
        {newName && vaults.length === 0
          ? "Allow a vault in Settings › Obsidian to create notes."
          : "No notes match."}
      </li>
    {:else if newName && vaults.length === 0}
      <li class="none" role="presentation">
        Allow a vault in Settings › Obsidian to create notes.
      </li>
    {/if}
  </ul>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
  /* A card under the title bar, like the action panel. */
  .drop {
    position: absolute;
    top: var(--size-quick-bar);
    right: var(--space-0);
    left: var(--space-0);
    z-index: var(--z-popover);
    display: flex;
    flex-direction: column;
    width: min(var(--size-action-panel), calc(100% - var(--space-6)));
    max-height: calc(100% - var(--size-quick-bar) - var(--space-4));
    margin: var(--space-0) auto;
    overflow: hidden;
    color: var(--color-text);
    /* Frosted glass, so what is behind it is blurred rather than showing through. */
    background: var(--color-glass-menu);
    backdrop-filter: blur(var(--size-blur-menu)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  input {
    flex: none;
    padding: var(--space-3) var(--space-4);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: none;
    border: none;
    border-bottom: var(--border-width) solid var(--color-border);
    outline: none;
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-2);
    overflow-y: auto;
    list-style: none;
  }
  .heading {
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  button {
    display: flex;
    flex-direction: column;
    gap: var(--space-0);
    width: 100%;
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button.active {
    background: var(--color-glass-hover);
  }
  .t,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .dot {
    flex: none;
    width: var(--space-1);
    height: var(--space-1);
    background: var(--color-accent);
    border-radius: var(--radius-full);
  }
  .none {
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .error {
    margin: var(--space-0);
    padding: var(--space-2) var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    border-top: var(--border-width) solid var(--color-border);
  }
</style>
