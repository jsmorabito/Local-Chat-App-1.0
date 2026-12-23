<script lang="ts">
  // The floating window's Checklist view: Task App's checklist (see lib/appChecklist).
  import { onMount, tick, untrack } from "svelte";
  import type { AppChecklist } from "../lib/appChecklist.svelte";
  import { openRouteInMainWindow } from "../lib/backend";
  import Button from "./ui/Button.svelte";
  import Notice from "./ui/Notice.svelte";
  import Spinner from "./ui/Spinner.svelte";

  interface Props {
    list: AppChecklist;
    /** Counts the window's "new item" requests; each one puts the cursor in the add box. */
    addRequest?: number;
  }
  let { list, addRequest = 0 }: Props = $props();

  let box = $state<HTMLInputElement | null>(null);

  // The box is ready to type in as soon as it is there.
  const focusOnMount = (node: HTMLInputElement) => node.focus();
  let seenRequest = untrack(() => addRequest);
  $effect(() => {
    if (addRequest === seenRequest) return;
    seenRequest = addRequest;
    box?.focus();
  });

  async function add(text: string) {
    // A line that wasn't saved goes back in the box, unless you've started on another.
    if (!(await list.add(text)) && !list.draft) list.draft = text;
  }

  function submit(event: Event) {
    event.preventDefault();
    const text = list.draft.trim();
    if (!text) return;
    list.draft = "";
    void add(text);
    box?.focus();
  }

  /** The Enter that picks a word in an input method (Japanese, say) doesn't add the item. */
  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Enter" && (event.isComposing || event.keyCode === 229))
      event.preventDefault();
  }

  /** Several pasted lines become one item each, joined to what is already in the box. */
  function onpaste(event: ClipboardEvent) {
    const pasted = event.clipboardData?.getData("text/plain") ?? "";
    // Mac, Linux and Windows line endings.
    const lines = (text: string) =>
      text
        .split(/\r\n|\r|\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (lines(pasted).length < 2) return;
    event.preventDefault();
    const input = event.currentTarget as HTMLInputElement;
    const start = input.selectionStart ?? list.draft.length;
    const end = input.selectionEnd ?? start;
    const all = lines(list.draft.slice(0, start) + pasted + list.draft.slice(end));
    list.draft = "";
    for (const line of all) void list.add(line);
  }

  /** A ticked row moves to the other group, which drops keyboard focus: put it back. */
  async function toggle(id: string, box: HTMLInputElement) {
    const focused = document.activeElement === box;
    const saving = list.setDone(id, box.checked);
    const refocus = async () => {
      await tick();
      if (focused && document.activeElement === document.body && box.isConnected) box.focus();
    };
    await refocus();
    // A failed call moves the row back.
    await saving;
    await refocus();
  }

  onMount(() => {
    void list.load();
    // Your apps connect a moment after the app starts, so the first look can find none.
    let looks = 0;
    const lookAgain = setInterval(() => {
      if (list.connection || ++looks > 10) clearInterval(lookAgain);
      else void list.load();
    }, 3000);
    // The list also changes in Task App: read it again when you come back.
    const onFocus = () => void list.load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(lookAgain);
      window.removeEventListener("focus", onFocus);
    };
  });
</script>

<div class="checklist">
  {#if list.connection === null}
    <div class="empty">
      <p>
        Connect Task App in Settings to see your checklist here. If it's already connected, update
        it. You may need to reconnect it before the new tools show up.
      </p>
      <Button onclick={() => void openRouteInMainWindow("#/settings/integrations/task-app")}>
        Open Settings
      </Button>
    </div>
  {:else if list.connection}
    <form onsubmit={submit}>
      <input
        type="text"
        aria-label="Add an item"
        placeholder="Add an item"
        autocomplete="off"
        bind:this={box}
        bind:value={list.draft}
        use:focusOnMount
        {onkeydown}
        {onpaste}
      />
    </form>
  {/if}
  <div class="list">
    {#if list.loadError}
      <Notice tone="danger">{list.loadError}</Notice>
    {/if}
    {#each list.problems as problem, i (i)}
      <Notice tone="danger">
        {problem}
        {#snippet actions()}
          <Button size="sm" onclick={() => list.problems.splice(i, 1)}>Dismiss</Button>
        {/snippet}
      </Notice>
    {/each}
    {#if list.connection !== null}
      {#if list.rows.length > 0}
        <ul>
          {#each list.rows as row (row.key)}
            <li class:done={row.done}>
              <label>
                <input
                  type="checkbox"
                  checked={row.done}
                  disabled={!row.id}
                  onchange={(e) => {
                    if (row.id) void toggle(row.id, e.currentTarget);
                  }}
                />
                <span>{row.text}</span>
              </label>
            </li>
          {/each}
        </ul>
      {:else if list.loaded}
        <p class="empty">Your checklist is empty.</p>
      {:else if !list.loadError}
        <div class="loading"><Spinner label="Loading your checklist" /></div>
      {/if}
    {/if}
  </div>
</div>

<style>
  /* The floating header sits over the top of the page, so the content starts below it. */
  .checklist {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
    padding-top: var(--size-quick-bar);
  }
  form {
    display: flex;
    flex: none;
    padding: var(--space-0) var(--space-3) var(--space-2);
  }
  input[type="text"] {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: none;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  input[type="text"]::placeholder {
    color: var(--color-text-faint);
  }
  .list {
    flex: 1;
    min-height: var(--space-0);
    padding: var(--space-0) var(--space-3) var(--space-4);
    overflow-y: auto;
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  label {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-text);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  label:hover {
    background: var(--color-glass-hover);
  }
  label span {
    min-width: var(--space-0);
    overflow-wrap: anywhere;
  }
  input[type="checkbox"] {
    flex: none;
    accent-color: var(--color-accent);
  }
  .done label {
    color: var(--color-text-faint);
  }
  .done span {
    text-decoration: line-through;
  }
  .empty {
    margin: var(--space-4) var(--space-0);
    padding: var(--space-0) var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-align: center;
  }
  .loading {
    display: flex;
    justify-content: center;
    margin-top: var(--space-4);
  }
</style>
