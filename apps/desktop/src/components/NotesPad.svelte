<script lang="ts">
  import { onMount } from "svelte";
  import { createScope } from "../lib/scope";
  import {
    chatLibraries,
    createChat,
    getSettings,
    onChatFileChanged,
    readChat,
    writeChat,
  } from "../lib/backend";

  /** The note lives in a plain Markdown file in your first chat folder, so Obsidian sees it too. */
  const FOLDER = "Notes";
  const NAME = "Floating note";
  /** How long after you stop typing the note is saved. */
  const SAVE_DELAY_MS = 400;

  let text = $state("");
  /** Whether the note has been read from disk (or found missing), so typing can't race the load. */
  let ready = $state(false);
  /** What a read of a file that isn't there reports (from the file system or the stand-in). */
  const MISSING = /no such (file|chat)|not found|os error 2\b/i;
  /** The note exists but couldn't be read, so it is left as it is. */
  let blocked = $state(false);
  /** Set when no chat folder exists to keep the note in. */
  let problem = $state<string | null>(null);
  let area: HTMLTextAreaElement | undefined = $state(undefined);

  let library = $state<string | undefined>(undefined);
  /** Where the note is on disk; unset until it has been saved once. */
  let path: string | undefined;
  /** The version of the file we last read or wrote, to make saves conditional. */
  let version: string | undefined;
  /** What the file held at that point, to tell an edit from a reload. */
  let saved = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Saves run one at a time, so a second edit can't race the first. */
  let chain: Promise<void> = Promise.resolve();

  const count = $derived(text.length);

  async function load() {
    try {
      const { settings } = await getSettings();
      library = chatLibraries(settings.libraries)[0]?.id;
    } catch {
      library = undefined;
    }
    if (!library) {
      problem = "Add a chat folder in Settings to keep notes.";
      ready = true;
      return;
    }
    try {
      const file = await readChat(library, `${FOLDER}/${NAME}.md`);
      path = `${FOLDER}/${NAME}.md`;
      version = file.version;
      saved = file.text;
      text = file.text;
    } catch (e) {
      // A missing file just means no note yet: it is created when you first type something.
      // Any other failure leaves the note alone, so a save can't write a second copy beside it.
      if (!MISSING.test(String(e))) {
        problem = `Couldn't open the note: ${String(e)}`;
        blocked = true;
      }
    }
    ready = true;
    queueMicrotask(() => area?.focus());
  }

  /** Take a newer copy from disk. Edits you hadn't saved yet are kept below it, not dropped. */
  function adopt(disk: { text: string; version: string }, mine: string) {
    version = disk.version;
    saved = disk.text;
    text = mine === disk.text || mine === "" ? disk.text : `${disk.text}\n\n---\n\n${mine}`;
  }

  async function saveNow() {
    if (!library || !ready || blocked) return;
    const mine = text;
    if (mine === saved) return;
    try {
      if (path === undefined) {
        if (mine === "") return;
        path = await createChat(library, FOLDER, NAME, mine);
        const file = await readChat(library, path);
        version = file.version;
        saved = mine;
        return;
      }
      const result = await writeChat(library, path, mine, version);
      if (result.status === "written") {
        version = result.version;
        saved = mine;
      } else if (result.current) {
        // It changed on disk while you were typing.
        // Keep what you typed while this save ran, not just what it started with.
        adopt(result.current, text);
        problem = "This note changed elsewhere, so your latest edits were added below it.";
        scheduleSave();
      } else {
        // It was deleted: write it out again.
        const created = await createChat(library, FOLDER, NAME, mine);
        path = created;
        const file = await readChat(library, created);
        version = file.version;
        saved = mine;
      }
    } catch (e) {
      problem = `Couldn't save the note: ${String(e)}`;
    }
  }

  function scheduleSave() {
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY_MS);
  }

  /** Save now, after any save already running. */
  export function flush(): Promise<void> {
    clearTimeout(timer);
    chain = chain.then(saveNow);
    return chain;
  }

  function oninput() {
    problem = null;
    scheduleSave();
  }

  onMount(() => {
    const scope = createScope();
    // The note changed outside this window (say, in Obsidian): show it unless you're mid-edit.
    scope.keep(
      onChatFileChanged((change) => {
        if (!library || change.libraryId !== library || change.path !== path) return;
        if (change.kind !== "changed" || text !== saved) return;
        readChat(library, change.path)
          .then((file) => {
            if (text === saved && file.version !== version) adopt(file, text);
          })
          .catch(() => {});
      }),
    );
    void load();
    // Leaving the window (or this mode) saves what you typed.
    const onblur = () => void flush();
    window.addEventListener("blur", onblur);
    return () => {
      window.removeEventListener("blur", onblur);
      void flush();
      scope.dispose();
    };
  });
</script>

<div class="notes">
  <textarea
    bind:this={area}
    bind:value={text}
    {oninput}
    disabled={!ready || !library || blocked}
    placeholder="Start typing…"
    aria-label="Note"
    spellcheck="true"></textarea>
  {#if problem}
    <p class="problem" role="alert">{problem}</p>
  {/if}
  <p class="count" aria-live="off">{count} {count === 1 ? "character" : "characters"}</p>
</div>

<style>
  .notes {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
  }
  /* The floating header sits over the top of the page, so the text starts below it. */
  textarea {
    flex: 1;
    min-height: var(--space-0);
    padding: var(--size-quick-bar) var(--space-4) var(--space-8);
    font: inherit;
    font-size: var(--font-size-chat);
    line-height: var(--line-height-chat);
    color: var(--color-text);
    resize: none;
    background: none;
    border: none;
    outline: none;
  }
  textarea::placeholder {
    color: var(--color-text-faint);
  }
  .count {
    position: absolute;
    right: var(--space-0);
    bottom: var(--space-2);
    left: var(--space-0);
    margin: var(--space-0);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
    text-align: center;
    pointer-events: none;
  }
  .problem {
    position: absolute;
    right: var(--space-3);
    bottom: var(--space-8);
    left: var(--space-3);
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
  }
</style>
