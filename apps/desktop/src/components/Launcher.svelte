<script lang="ts">
  // The launcher window: type, and what matches is listed under the box: a sum's answer, saved
  // quicklinks, apps, system actions, chats, notes, files (if turned on), and a last row that
  // searches the web. What you picked last time for the same text is first. Arrow keys move,
  // Enter opens the highlighted row, Esc closes the window.
  import { onMount } from "svelte";
  import {
    currencyRates,
    getSettings,
    launcherHide,
    launcherSetHeight,
    onLauncherShown,
    openApp,
    openChatFromLauncher,
    openFile,
    openNote,
    openQuicklink,
    runSystemAction,
    searchApps,
    searchChats,
    searchFiles,
    searchNotes,
    searchSystemActions,
    webOptions,
    webSearch,
    type AppEntry,
    type FileHit,
    type Quicklink,
    type SearchHit,
    type SystemAction,
  } from "../lib/backend";
  import { keyOf } from "../lib/chats";
  import { calculate, needsRates, type Rates } from "../lib/launcherCalc";
  import { picked, promote, remember } from "../lib/launcherHistory";
  import { createScope } from "../lib/scope";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";
  import { hasIcon, type IconName } from "../lib/icons";

  /** One line in the results. */
  interface Row {
    /** Tells rows apart, and is what is remembered when you pick one. */
    key: string;
    label: string;
    /** A short note on the right: what kind of thing it is, or what Enter does. */
    hint?: string;
    icon?: string;
    /** An app's path, to draw its own icon. */
    app?: string;
    /** It ends your session, so it needs a second Enter or click. */
    confirm?: boolean;
    failed: string;
    run: () => Promise<unknown>;
  }

  /** What one search found. */
  interface Found {
    apps: AppEntry[];
    actions: SystemAction[];
    chats: SearchHit[];
    notes: FileHit[];
    files: FileHit[];
    rates: Rates | null;
  }

  const NOTHING: Found = { apps: [], actions: [], chats: [], notes: [], files: [], rates: null };
  /** Chats, notes and files are searched from this many letters. */
  const MIN_NAMED = 2;

  let query = $state("");
  /** What was found for `answered`. */
  let found = $state.raw<Found>(NOTHING);
  /** The row waiting for a second Enter. */
  let armed = $state<string | null>(null);
  /** The text `found` was searched for. */
  let answered = $state("");
  /** The row you moved to; none means the first, whatever arrives. */
  let selected = $state<string | null>(null);
  let problem = $state<string | null>(null);
  /** The search engine's name for the last row ("the web" until it is known or if it's custom). */
  let engine = $state("the web");
  let quicklinks = $state.raw<Quicklink[]>([]);
  let input: HTMLInputElement | undefined = $state(undefined);
  let list: HTMLUListElement | undefined = $state(undefined);
  let root: HTMLElement | undefined = $state(undefined);
  /** Counts the searches made, so an answer to an earlier one is dropped. */
  let asked = 0;
  /** The latest search, so Enter can wait for it instead of opening from an older list. */
  let pending: Promise<void> = Promise.resolve();
  /** The same search with its slower parts (chats, notes, files, rates) in too. */
  let complete: Promise<unknown> = Promise.resolve();

  const text = $derived(query.trim());

  function rowsFor(value: string, results: Found): Row[] {
    const rows: Row[] = [];
    const answer = calculate(value, results.rates);
    if (answer) {
      rows.push({
        key: "calc",
        label: answer.label,
        hint: "Enter to copy",
        icon: "copy",
        failed: "copy the answer",
        run: () => navigator.clipboard.writeText(answer.copy),
      });
    }
    const [first = "", ...rest] = value.split(/\s+/);
    const link = quicklinks.find((l) => l.keyword.toLowerCase() === first.toLowerCase());
    if (link && rest.length) {
      const words = rest.join(" ");
      rows.push({
        key: `link:${link.keyword}`,
        label: `Search ${link.name} for “${words}”`,
        icon: "link",
        failed: `search ${link.name}`,
        run: () => openQuicklink(link.keyword, words),
      });
    }
    for (const app of results.apps) {
      rows.push({
        key: `app:${app.path}`,
        label: app.name,
        app: app.path,
        failed: `open ${app.name}`,
        run: () => openApp(app.path),
      });
    }
    for (const action of results.actions) {
      rows.push({
        key: `action:${action.id}`,
        label: action.name,
        icon: hasIcon(action.icon) ? action.icon : "settings",
        confirm: action.confirm,
        failed: action.name.toLowerCase(),
        run: () => runSystemAction(action.id),
      });
    }
    for (const chat of results.chats) {
      const key = keyOf(chat);
      rows.push({
        key: `chat:${key}`,
        label: chat.title || "Untitled",
        hint: "Chat",
        icon: "message-square",
        failed: "open the chat",
        run: () => openChatFromLauncher(key),
      });
    }
    for (const note of results.notes) {
      rows.push({
        key: `note:${note.path}`,
        label: note.name.replace(/\.md$/, ""),
        hint: "Note",
        icon: "file-text",
        failed: "open the note",
        run: () => openNote(note.path),
      });
    }
    for (const file of results.files) {
      rows.push({
        key: `file:${file.path}`,
        label: file.name,
        // The folder it is in, to tell files with the same name apart.
        hint: file.path.split("/").slice(-2, -1)[0],
        icon: "file",
        failed: "open the file",
        run: () => openFile(file.path),
      });
    }
    if (value) {
      rows.push({
        key: "web",
        label: `Search ${engine} for “${value}”`,
        icon: "search",
        failed: "search the web",
        run: () => webSearch(value),
      });
    }
    return promote(value, rows);
  }

  // Until the answer for new text is in, the last answer stays listed (but not its sum).
  const rows = $derived(rowsFor(text, text ? found : NOTHING));
  const current = $derived(
    Math.max(
      rows.findIndex((row) => row.key === selected),
      0,
    ),
  );

  /**
   * Lists the apps and actions as soon as they are found, then adds the slower results as they
   * come. The promise is settled once the apps are listed.
   */
  async function search(value: string) {
    const turn = ++asked;
    complete = Promise.resolve();
    if (!value) {
      found = NOTHING;
      answered = "";
      return;
    }
    const results: Found = { ...NOTHING };
    let listed = false;
    const publish = () => {
      if (listed && turn === asked) found = { ...results };
    };
    const add = <K extends keyof Found>(key: K, search: Promise<Found[K]>) =>
      search.then(
        (result) => {
          results[key] = result;
          publish();
        },
        // These are extras: only the app search failing is worth telling you about.
        () => {},
      );
    const extras: Promise<void>[] = [];
    if (value.length >= MIN_NAMED) {
      extras.push(
        add(
          "chats",
          searchChats({ text: value, limit: 4, skipHelpers: true }).then((r) => r.hits),
        ),
        add("notes", searchNotes(value)),
        add("files", searchFiles(value)),
      );
    }
    if (needsRates(value)) extras.push(add("rates", currencyRates()));
    complete = Promise.all(extras);
    try {
      const [apps, actions] = await Promise.all([
        searchApps(value),
        searchSystemActions(value).catch(() => []),
      ]);
      if (turn !== asked) return;
      results.apps = apps;
      results.actions = actions;
    } catch (e) {
      if (turn !== asked) return;
      problem = `Couldn't search apps: ${String(e)}`;
    }
    listed = true;
    publish();
    answered = value;
  }

  function typed() {
    selected = null;
    armed = null;
    problem = null;
    pending = search(text);
  }

  async function choose(row: Row | undefined) {
    if (!row) return;
    problem = null;
    // One stray key mustn't end the session.
    if (row.confirm && armed !== row.key) {
      armed = row.key;
      return;
    }
    armed = null;
    try {
      // A sum's answer is different each time, so it isn't worth remembering.
      if (row.key !== "calc") remember(text, row.key);
      await row.run();
      void launcherHide();
    } catch (e) {
      problem = `Couldn't ${row.failed}: ${String(e)}`;
    }
  }

  /** Opens the highlighted row once the list is for what is in the box. */
  async function openFirstAnswer() {
    // A sum is answered without searching, and copying must happen at the key press: the
    // webview may refuse the clipboard after a wait.
    if (rows[current]?.key === "calc") return choose(rows[current]);
    await pending;
    // Typing again meanwhile started another search; that one's answer is for another Enter.
    if (answered !== text) return;
    // What you picked last time, or a conversion, may still be on its way.
    const last = picked(text);
    const awaited = (last && !rows.some((row) => row.key === last)) || needsRates(text);
    if (awaited) {
      const typedThen = text;
      await complete;
      if (typedThen !== text) return;
      // A conversion that has only now arrived takes another Enter, so it can be copied.
      if (rows[current]?.key === "calc") return;
    }
    await choose(rows[current]);
  }

  /** Reads which engine is chosen, so the last row can name it, and your quicklinks. */
  async function loadSettings() {
    try {
      const [{ settings }, options] = await Promise.all([getSettings(), webOptions()]);
      engine = options.engines.find((e) => e.id === settings.web?.engine)?.name ?? "the web";
      quicklinks = settings.launcher?.quicklinks ?? [];
    } catch {
      engine = "the web";
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      void launcherHide();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      selected = rows[(current + step + rows.length) % rows.length]?.key ?? null;
      armed = null;
      queueMicrotask(() =>
        list?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }),
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      void openFirstAnswer();
    }
  }

  /** Starts over: an empty box with the keyboard in it. */
  function reset() {
    asked++;
    pending = Promise.resolve();
    complete = Promise.resolve();
    query = "";
    found = NOTHING;
    armed = null;
    answered = "";
    selected = null;
    problem = null;
    input?.focus();
    void loadSettings();
  }

  onMount(() => {
    input?.focus();
    void loadSettings();
    const scope = createScope();
    scope.keep(onLauncherShown(reset));
    return scope.dispose;
  });

  // The window is as tall as its content: the box alone, or with the results.
  $effect(() => {
    if (!root) return;
    const el = root;
    const fit = () => void launcherSetHeight(Math.ceil(el.getBoundingClientRect().height));
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    fit();
    return () => observer.disconnect();
  });
</script>

<svelte:window {onkeydown} />

<!-- Clicking the glass around the box keeps the keyboard in the box. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="launcher"
  bind:this={root}
  onpointerdown={(event) => {
    if (!(event.target as HTMLElement).closest("button, input")) {
      event.preventDefault();
      input?.focus();
    }
  }}
>
  <input
    bind:this={input}
    bind:value={query}
    oninput={typed}
    type="text"
    placeholder="Search, calculate or convert…"
    aria-label="Search apps"
    autocomplete="off"
    spellcheck="false"
  />
  {#if rows.length > 0}
    <ul bind:this={list} role="listbox" aria-label="Results">
      {#each rows as row, n (row.key)}
        <li role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={n === current}
            class:active={n === current}
            tabindex="-1"
            onpointermove={() => (selected = row.key)}
            onclick={() => void choose(row)}
          >
            {#if row.app}
              <AppIcon path={row.app} fallback="app-window" />
            {:else}
              <Icon name={row.icon as IconName} size="var(--size-icon-md)" />
            {/if}
            <span class="label">{row.label}</span>
            {#if armed === row.key}
              <span class="confirm">Press Enter again to confirm</span>
            {:else if row.hint}
              <span class="hint">{row.hint}</span>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if problem}
    <p class="note problem" role="alert">{problem}</p>
  {/if}
</div>

<style>
  .launcher {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    color: var(--color-text);
    background: var(--color-panel-glass);
    border-radius: var(--radius-card);
  }
  :global(html.solid-glass) .launcher {
    background: var(--color-bg);
    border: var(--border-width) solid var(--color-border);
  }
  input {
    flex: none;
    padding: var(--space-4) var(--space-5);
    font: inherit;
    font-size: var(--font-size-lg);
    color: var(--color-text);
    background: none;
    border: none;
    outline: none;
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-2);
    overflow-y: auto;
    list-style: none;
    border-top: var(--border-width) solid var(--color-border);
  }
  button {
    display: flex;
    align-items: center;
    gap: var(--space-3);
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
    background: var(--color-bg-subtle);
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .hint {
    flex: none;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .confirm {
    flex: none;
    font-size: var(--font-size-xs);
    color: var(--color-danger);
  }
  .note {
    margin: var(--space-0);
    padding: var(--space-3) var(--space-5);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    border-top: var(--border-width) solid var(--color-border);
  }
  .note.problem {
    color: var(--color-danger);
  }
</style>
