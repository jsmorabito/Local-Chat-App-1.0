<script lang="ts">
  import { onMount } from "svelte";
  import {
    createNoteEditor,
    rememberIssue,
    type NoteEditor,
    type NoteSelection,
  } from "../lib/noteEditor";
  import { issueLink } from "../lib/taskCreate";
  import type { Issue } from "../lib/issues";
  import TaskDialog from "./TaskDialog.svelte";
  import { itemsFromText, updateChecklist, withItems } from "../lib/checklist";
  import { createScope } from "../lib/scope";
  import {
    chatLibraries,
    createChat,
    getSettings,
    onAppWillRestart,
    onChatFileChanged,
    onVoiceMainKey,
    onVoiceMainTranscript,
    onQuickPointerAt,
    onVoicePartial,
    onVoiceState,
    readChat,
    voiceCancel,
    voiceNoteFocus,
    voiceNoteOpen,
    writeChat,
  } from "../lib/backend";

  interface Props {
    /** An existing note to edit (in an Obsidian vault you approved); unset for the floating note. */
    target?: { library: string; path: string } | null;
    /** "Ask in side chat" on highlighted text: the window opens its side chat with it quoted. */
    onask?: (quote: string) => void;
  }
  let { target = null, onask }: Props = $props();
  // The note is chosen when the pad is made: choosing another makes a new pad.
  // svelte-ignore state_referenced_locally
  const chosen = target;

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
  let host: HTMLDivElement | undefined = $state(undefined);
  let editor = $state.raw<NoteEditor | undefined>(undefined);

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

  /** The words you've highlighted, which the toolbar over them acts on. */
  let picked = $state<NoteSelection | null>(null);
  /** The mouse button is down while you drag a highlight: the toolbar waits until you let go. */
  let dragging = $state(false);
  let notesEl: HTMLDivElement | undefined = $state(undefined);
  /** The toolbar's height, for keeping it clear of the header; its width is measured once shown. */
  const TOOLBAR_HEIGHT = 40;
  /** Half the width to assume until the toolbar has been measured. */
  const TOOLBAR_HALF_WIDTH = 100;
  let toolbarWidth = $state(0);
  /** A short note beside the toolbar's work: what was added to the checklist. */
  let toast = $state<string | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  /** Where the toolbar goes, relative to the pad: above the highlight, or below it near the top. */
  const toolbarAt = $derived.by(() => {
    if (!picked || !notesEl) return null;
    const box = notesEl.getBoundingClientRect();
    const above = picked.top - box.top - TOOLBAR_HEIGHT;
    const clear = above >= 0 ? above : picked.bottom - box.top + 6;
    // The bar is centred on its `left`, so keep half its real width inside each edge.
    const half = toolbarWidth > 0 ? toolbarWidth / 2 : TOOLBAR_HALF_WIDTH;
    const left = Math.min(Math.max(picked.x - box.left, half), Math.max(box.width - half, half));
    return { left, top: Math.max(clear, 0) };
  });

  function say(message: string) {
    toast = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 2500);
  }

  async function addToChecklist() {
    const items = itemsFromText(picked?.text ?? "");
    if (items.length === 0) return;
    try {
      await updateChecklist((t) => withItems(t, items));
      say(
        items.length === 1 ? "Added to your checklist" : `Added ${items.length} to your checklist`,
      );
      problem = null;
    } catch (e) {
      problem = `Couldn't add it to the checklist: ${String(e)}`;
    }
  }

  /** The highlight a task is being made from; the dialog takes the keyboard, so it is kept here. */
  let taskFrom = $state<NoteSelection | null>(null);

  function createTask() {
    if (!picked) return;
    taskFrom = picked;
    picked = null;
  }

  /** The task exists: its chip takes the place of the words it was made from. */
  function taskCreated(issue: Issue) {
    const from = taskFrom;
    taskFrom = null;
    rememberIssue(issue);
    if (from) editor?.replaceText(from.from, from.to, from.text, issueLink(issue));
    say(`Created ${issue.identifier}`);
    queueMicrotask(() => editor?.focus());
  }

  function askInSideChat() {
    const quote = picked?.text.trim();
    if (!quote) return;
    onask?.(quote);
    picked = null;
  }

  /** The words last highlighted in the note, for the side chat; kept until the note changes. */
  let lastPicked = $state("");
  $effect(() => {
    const now = picked?.text.trim();
    if (now) lastPicked = now;
  });
  $effect(() => {
    // Highlighted words that are no longer in the note are not what is meant.
    if (lastPicked && !text.includes(lastPicked)) lastPicked = "";
  });
  export function selected(): string {
    return lastPicked;
  }

  /** Makes a change the side chat suggested. Only a unique match is changed, so it can't land in
   *  the wrong place. */
  export function applyEdit(
    find: string,
    insert: string,
  ): "done" | "already" | "missing" | "ambiguous" {
    return editor?.replaceExact(find, insert) ?? "missing";
  }

  /** What the note says right now, for the side chat. */
  export function content(): string {
    return text;
  }

  /** The talk key's dictation into this note while it runs: the words heard so far, or null once
   *  they are being transcribed. The finished text goes in at the cursor. */
  let dictating = $state<{ text: string | null } | null>(null);

  async function load() {
    if (chosen) {
      library = chosen.library;
      try {
        const file = await readChat(chosen.library, chosen.path);
        path = chosen.path;
        version = file.version;
        saved = file.text;
        text = file.text;
      } catch (e) {
        problem = `Couldn't open the note: ${String(e)}`;
        blocked = true;
      }
      ready = true;
      queueMicrotask(() => editor?.focus());
      return;
    }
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
    queueMicrotask(() => editor?.focus());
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
      } else if (chosen) {
        // A vault note deleted elsewhere is not brought back behind your back.
        problem = "This note was deleted elsewhere, so your edits aren't saved.";
        blocked = true;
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

  function oninput(next: string) {
    text = next;
    problem = null;
    scheduleSave();
  }

  // The editor follows reloads from disk (and merges); typing flows the other way.
  $effect(() => {
    editor?.setText(text);
  });
  $effect(() => {
    editor?.setEditable(ready && !!library && !blocked);
  });

  onMount(() => {
    if (host) {
      editor = createNoteEditor(host, {
        text: "",
        label: "Note",
        placeholder: "Start typing…",
        editable: false,
        onChange: oninput,
        // The talk key dictates into the note while it has the keyboard, not into the quick
        // action window.
        onFocusChange: (focused) => void voiceNoteFocus(focused),
        onSelect: (selection) => {
          picked = selection;
          // A click in the note that leaves nothing highlighted: what was highlighted is no longer
          // what you mean. (Leaving the note, to use the side chat, keeps it.)
          if (!selection && editor?.view.hasFocus) lastPicked = "";
        },
      });
    }
    const scope = createScope();
    void voiceNoteOpen(true);
    // The app restarts from Settings: save what is still waiting first.
    scope.keep(onAppWillRestart(() => void flush()));
    // An inactive window gets no mouse events, so where the pointer is comes from the app:
    // it shows the grip on the bullet under the pointer.
    scope.keep(onQuickPointerAt((point) => editor?.pointerAt(point ? point.y : null)));
    // Only the dictation for this note: the talk key's while the note has the keyboard.
    scope.keep(
      onVoiceMainKey(() => {
        if (!dictating) dictating = { text: "" };
      }),
    );
    scope.keep(
      onVoiceState((e) => {
        if (!dictating) return;
        if (e.state === "transcribing") dictating = { text: null };
        else if (e.state === "error") {
          dictating = null;
          problem = e.detail ?? "Dictation didn't work.";
        } else if (e.state === "idle") {
          // Nothing heard just leaves the note as it was.
          dictating = null;
        }
      }),
    );
    scope.keep(
      onVoicePartial((words) => {
        if (dictating && dictating.text !== null) dictating = { text: words };
      }),
    );
    scope.keep(
      onVoiceMainTranscript((words) => {
        if (!dictating) return;
        editor?.insertAtCursor(words);
        editor?.focus();
      }),
    );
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
    // Leaving the window (or this mode) saves what you typed. Coming back to a vault note takes
    // what Obsidian saved meanwhile (the app's file watcher doesn't cover vaults).
    const onblur = () => void flush();
    const onfocus = () => {
      if (!chosen || !path || blocked || text !== saved) return;
      readChat(chosen.library, path)
        .then((file) => {
          if (text === saved && file.version !== version) adopt(file, text);
        })
        .catch(() => {});
    };
    // The toolbar follows the words when the note scrolls, and waits while you drag a highlight.
    const onscroll = () => (picked = editor?.selection() ?? null);
    const onup = () => {
      if (!dragging) return;
      dragging = false;
      picked = editor?.selection() ?? null;
    };
    const ondown = () => (dragging = true);
    editor?.view.scrollDOM.addEventListener("scroll", onscroll, { passive: true });
    host?.addEventListener("pointerdown", ondown);
    window.addEventListener("pointerup", onup);
    window.addEventListener("blur", onblur);
    window.addEventListener("focus", onfocus);
    return () => {
      editor?.view.scrollDOM.removeEventListener("scroll", onscroll);
      host?.removeEventListener("pointerdown", ondown);
      window.removeEventListener("pointerup", onup);
      clearTimeout(toastTimer);
      window.removeEventListener("blur", onblur);
      window.removeEventListener("focus", onfocus);
      void flush();
      // Leaving while listening throws the recording away. One already being transcribed
      // goes on: with the note gone, its words open in the quick action chat.
      if (dictating?.text !== null && dictating) void voiceCancel();
      void voiceNoteOpen(false);
      void voiceNoteFocus(false);
      scope.dispose();
      editor?.destroy();
    };
  });
</script>

<div class="notes" bind:this={notesEl}>
  <div class="editor" bind:this={host}></div>
  {#if picked && toolbarAt && !dragging}
    <!-- Pressing a button must not take the keyboard from the note, or the highlight would go. -->
    <div
      class="selection-bar"
      role="toolbar"
      aria-label="Highlighted text"
      tabindex="-1"
      bind:offsetWidth={toolbarWidth}
      style:left="{toolbarAt.left}px"
      style:top="{toolbarAt.top}px"
      onmousedown={(e) => e.preventDefault()}
    >
      <button type="button" onclick={() => void addToChecklist()}>Add to checklist</button>
      <span class="divider" aria-hidden="true"></span>
      <button type="button" onclick={createTask}>Create task</button>
      <span class="divider" aria-hidden="true"></span>
      <button type="button" onclick={askInSideChat}>Ask in side chat</button>
    </div>
  {/if}
  {#if taskFrom}
    <TaskDialog
      quote={taskFrom.text}
      onClose={() => {
        taskFrom = null;
        queueMicrotask(() => editor?.focus());
      }}
      onCreated={taskCreated}
    />
  {/if}
  {#if toast}
    <p class="toast" role="status">{toast}</p>
  {/if}
  {#if problem}
    <p class="problem" role="alert">{problem}</p>
  {/if}
  {#if dictating}
    <p class="dictating" role="status">
      {dictating.text === null ? "Transcribing…" : dictating.text || "Listening…"}
    </p>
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
  /* The text fades out at the top, under the header, and at the bottom edge instead of being cut
     off; the count stays clear. */
  .editor {
    flex: 1;
    min-height: var(--space-0);
    mask-image: var(--size-fade-top-bottom-mask);
  }
  /* The floating header sits over the top of the page, so the text starts below it. */
  .editor :global(.cm-editor) {
    height: 100%;
    font-size: var(--font-size-chat);
    line-height: var(--line-height-chat);
    color: var(--color-text);
    background: none;
  }
  .editor :global(.cm-editor.cm-focused) {
    outline: none;
  }
  .editor :global(.cm-scroller) {
    padding: var(--size-quick-bar) var(--space-4) var(--space-8) var(--space-6);
    font-family: inherit;
    line-height: inherit;
  }
  .editor :global(.cm-content) {
    padding: var(--space-0);
    caret-color: var(--color-text);
  }
  .editor :global(.cm-line) {
    padding: var(--space-0);
  }
  .editor :global(.cm-cursor) {
    border-left-color: var(--color-text);
  }
  .editor :global(.cm-selectionBackground),
  .editor :global(.cm-focused .cm-selectionBackground) {
    background: var(--color-accent-subtle);
  }
  .editor :global(.cm-placeholder) {
    color: var(--color-text-faint);
  }
  /* The grip that moves a bullet sits in the left margin beside it, and a line shows where the
     bullet will land. */
  .editor :global(.note-drag-handle) {
    position: absolute;
    left: var(--space-1);
    z-index: var(--z-raised);
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--space-4);
    color: var(--color-text-muted);
    cursor: grab;
    border-radius: var(--radius-sm);
    touch-action: none;
  }
  .editor :global(.note-drag-handle[hidden]),
  .editor :global(.note-drop-line[hidden]) {
    display: none;
  }
  .editor :global(.note-drag-handle:hover) {
    color: var(--color-text);
    background: var(--color-glass-hover);
  }
  .editor :global(.note-drag-handle svg) {
    width: var(--size-icon);
    height: var(--size-icon);
  }
  .editor :global(.note-dragging),
  .editor :global(.note-dragging .note-drag-handle) {
    cursor: grabbing;
  }
  .editor :global(.note-drop-line) {
    position: absolute;
    right: var(--space-4);
    left: var(--space-6);
    z-index: var(--z-raised);
    height: var(--border-width-strong);
    pointer-events: none;
    background: var(--color-accent);
    border-radius: var(--radius-full);
  }
  /* The Markdown, drawn as you write it. */
  .editor :global(.note-h1) {
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
    line-height: var(--line-height-tight);
  }
  .editor :global(.note-h2) {
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
  }
  .editor :global(.note-h3) {
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
  }
  .editor :global(.note-quote) {
    padding-left: var(--space-3);
    color: var(--color-text-muted);
    border-left: var(--border-width-strong) solid var(--color-border-strong);
  }
  .editor :global(.note-bullet),
  .editor :global(.note-number) {
    color: var(--color-accent);
  }
  /* A larger dot, like Raycast's, without making the line taller. The dot's middle stays where
     a text-size dot's would be (0.35em above the baseline), which is where the drag grip is put. */
  /* The blank space and marker take a fixed width. A line that wraps is pulled back by that
     width and padded by it, so it starts under the text rather than under the dot. */
  .editor :global(.note-li) {
    padding-left: calc(var(--note-depth) * var(--size-bullet-indent) + var(--size-bullet-gutter));
    text-indent: calc(
      -1 * (var(--note-depth) * var(--size-bullet-indent) + var(--size-bullet-gutter))
    );
  }
  .editor :global(.note-bullet-gutter) {
    display: inline-block;
    width: calc(var(--note-depth) * var(--size-bullet-indent) + var(--size-bullet-gutter));
    text-indent: 0;
  }
  /* A nested bullet's dot moves right by its depth, so it sits under its parent's text. */
  .editor :global(.note-bullet) {
    /* The dot is drawn larger than the text, and em follows its size, so divide that out. */
    margin-left: calc(var(--note-depth) * var(--size-bullet-indent) / var(--font-scale-bullet));
    font-size: calc(var(--font-scale-bullet) * 1em);
    line-height: 0;
    vertical-align: calc(0.35em * (1 - var(--font-scale-bullet)) / var(--font-scale-bullet));
  }
  .editor :global(.note-link) {
    color: var(--color-accent);
    text-decoration: underline;
  }
  .editor :global(.note-strong) {
    font-weight: var(--font-weight-semibold);
  }
  .editor :global(.note-em) {
    font-style: italic;
  }
  .editor :global(.note-strike) {
    text-decoration: line-through;
  }
  .editor :global(.note-code) {
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
    color: var(--color-code-text);
    background: var(--color-code-bg);
    border-radius: var(--radius-sm);
  }
  .editor :global(.note-mark) {
    color: var(--color-text-faint);
  }
  /* A link to an issue, drawn like the chat's chip: status icon, identifier and title. */
  .editor :global(.note-issue) {
    padding: var(--size-chip-pad);
    color: var(--color-text);
    text-decoration: none;
    background: var(--color-bg-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .editor :global(.note-issue:hover) {
    border-color: var(--color-border-strong);
  }
  .editor :global(.note-issue .chip-icon) {
    display: inline-block;
    width: var(--size-chip-icon);
    height: var(--size-chip-icon);
    margin-right: var(--size-chip-gap);
    vertical-align: -0.12em;
  }
  .editor :global(.note-issue-id) {
    color: var(--color-text-muted);
  }
  /* Frosted glass over the highlight, like the window's other floating controls. */
  .selection-bar {
    position: absolute;
    z-index: var(--z-popover);
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1);
    font-size: var(--font-size-sm);
    white-space: nowrap;
    background: var(--color-glass-menu);
    backdrop-filter: blur(var(--size-blur-menu)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-outline);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    translate: -50% 0;
  }
  .selection-bar button {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .selection-bar button:hover {
    background: var(--color-glass-hover);
  }
  .selection-bar .divider {
    align-self: stretch;
    width: var(--border-width);
    margin: var(--space-1) var(--space-0);
    background: var(--color-glass-outline);
  }
  .toast {
    position: absolute;
    bottom: var(--space-8);
    right: var(--space-0);
    left: var(--space-0);
    z-index: var(--z-popover);
    width: fit-content;
    margin: var(--space-0) auto;
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-glass-menu);
    backdrop-filter: blur(var(--size-blur-menu)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-outline);
    border-radius: var(--radius-full);
    pointer-events: none;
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
  .dictating {
    position: absolute;
    right: var(--space-3);
    bottom: var(--space-8);
    left: var(--space-3);
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-accent);
    background: var(--color-accent-subtle);
    border-radius: var(--radius-md);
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
