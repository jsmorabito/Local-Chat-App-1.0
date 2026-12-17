<script lang="ts">
  // A change the side chat suggests to the note, with a button to make it. Nothing changes until
  // you press Apply, and only if the words are in the note exactly once.
  import type { EditResult, NoteEdit } from "../lib/sideChat";

  let {
    edit,
    onapply,
  }: {
    edit: NoteEdit;
    onapply: (edit: NoteEdit) => EditResult;
  } = $props();

  let result = $state<EditResult | null>(null);

  const kind = $derived(
    edit.replace.trim() === ""
      ? "Remove"
      : edit.replace === `~~${edit.find}~~`
        ? "Cross out"
        : "Replace",
  );
</script>

<div class="edit">
  <div class="what">
    <span class="kind">{kind}</span>
    <q class:gone={kind !== "Replace"}>{edit.find}</q>
    {#if kind === "Replace"}
      <span class="with">with</span> <q>{edit.replace}</q>
    {/if}
  </div>
  {#if result === "done" || result === "already"}
    <span class="status" role="status">{result === "done" ? "Done" : "Already done"}</span>
  {:else}
    <button type="button" onclick={() => (result = onapply(edit))}>Apply</button>
  {/if}
  {#if result === "missing"}
    <p class="problem" role="alert">That text isn't in the note any more.</p>
  {:else if result === "ambiguous"}
    <p class="problem" role="alert">That text appears more than once, so nothing was changed.</p>
  {/if}
</div>

<style>
  .edit {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
    justify-content: space-between;
    margin-top: var(--space-2);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  /* All of the text is shown, since Apply puts all of it in the note. */
  .what {
    flex: 1;
    max-height: var(--size-menu-max-height);
    overflow-y: auto;
    min-width: var(--space-0);
    overflow-wrap: anywhere;
  }
  .kind {
    font-weight: var(--font-weight-medium);
    color: var(--color-text-muted);
  }
  .with {
    color: var(--color-text-muted);
  }
  q {
    quotes: "“" "”";
  }
  q.gone {
    text-decoration: line-through;
  }
  button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .status {
    color: var(--color-success);
  }
  .problem {
    flex-basis: 100%;
    margin: var(--space-0);
    color: var(--color-danger);
  }
</style>
