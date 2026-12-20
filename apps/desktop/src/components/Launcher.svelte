<script lang="ts">
  // The launcher window: type, and the installed apps that match are listed under the box, with
  // a last row that searches the web for what you typed. Arrow keys move, Enter opens the
  // highlighted row, Esc closes the window.
  import { onMount } from "svelte";
  import {
    getSettings,
    launcherHide,
    launcherSetHeight,
    onLauncherShown,
    openApp,
    searchApps,
    webOptions,
    webSearch,
    type AppEntry,
  } from "../lib/backend";
  import { createScope } from "../lib/scope";
  import AppIcon from "./AppIcon.svelte";

  let query = $state("");
  /** The apps found for `answered`. */
  let apps = $state<AppEntry[]>([]);
  /** The text `apps` was searched for, so "no apps" isn't shown before the answer is in. */
  let answered = $state("");
  let active = $state(0);
  let problem = $state<string | null>(null);
  /** The search engine's name for the last row ("the web" until it is known or if it's custom). */
  let engine = $state("the web");
  let input: HTMLInputElement | undefined = $state(undefined);
  let list: HTMLUListElement | undefined = $state(undefined);
  let root: HTMLElement | undefined = $state(undefined);
  /** Counts the searches made, so an answer to an earlier one is dropped. */
  let asked = 0;
  /** The latest search, so Enter can wait for it instead of opening from an older list. */
  let pending: Promise<void> = Promise.resolve();

  const text = $derived(query.trim());
  /** The rows: the apps, then the web search once there is something to search for. */
  const rows = $derived(apps.length + (text ? 1 : 0));
  const current = $derived(Math.min(active, Math.max(rows - 1, 0)));

  async function search(value: string) {
    const turn = ++asked;
    if (!value) {
      apps = [];
      answered = "";
      return;
    }
    try {
      const found = await searchApps(value);
      if (turn !== asked) return;
      apps = found;
      answered = value;
    } catch (e) {
      if (turn !== asked) return;
      apps = [];
      answered = value;
      problem = `Couldn't search apps: ${String(e)}`;
    }
  }

  function typed() {
    active = 0;
    problem = null;
    pending = search(text);
  }

  async function launch(app: AppEntry | undefined) {
    if (!app) return;
    problem = null;
    try {
      await openApp(app.path);
      void launcherHide();
    } catch (e) {
      problem = `Couldn't open ${app.name}: ${String(e)}`;
    }
  }

  async function searchWeb() {
    problem = null;
    try {
      await webSearch(text);
      void launcherHide();
    } catch (e) {
      problem = `Couldn't search the web: ${String(e)}`;
    }
  }

  /** Opens the highlighted row once the list is for what is in the box. */
  async function openFirstAnswer() {
    await pending;
    // Typing again meanwhile started another search; that one's answer is for another Enter.
    if (answered !== text) return;
    const app = apps[current];
    if (app) void launch(app);
    else if (text) void searchWeb();
  }

  /** Reads which engine is chosen, so the last row can name it. */
  async function loadEngine() {
    try {
      const [{ settings }, options] = await Promise.all([getSettings(), webOptions()]);
      engine = options.engines.find((e) => e.id === settings.web?.engine)?.name ?? "the web";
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
      if (rows === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      active = (current + step + rows) % rows;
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
    query = "";
    apps = [];
    answered = "";
    active = 0;
    problem = null;
    input?.focus();
    void loadEngine();
  }

  onMount(() => {
    input?.focus();
    void loadEngine();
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

  const ICON =
    "M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM6 6h4v4H6z";
  // Linux has no frosted glass behind the window, so the see-through card would be unreadable.
  const SOLID = navigator.userAgent.includes("Linux");

  const SEARCH = "M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM11 11l3.5 3.5";
</script>

<svelte:window {onkeydown} />

<!-- Clicking the glass around the box keeps the keyboard in the box. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="launcher"
  class:solid={SOLID}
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
    placeholder="Search apps…"
    aria-label="Search apps"
    autocomplete="off"
    spellcheck="false"
  />
  {#if rows > 0}
    <ul bind:this={list} role="listbox" aria-label="Results">
      {#each apps as app, n (app.path)}
        <li role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={n === current}
            class:active={n === current}
            tabindex="-1"
            onpointermove={() => (active = n)}
            onclick={() => void launch(app)}
          >
            <AppIcon path={app.path} fallback={ICON} />
            <span class="label">{app.name}</span>
          </button>
        </li>
      {/each}
      {#if text}
        <li role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={apps.length === current}
            class:active={apps.length === current}
            tabindex="-1"
            onpointermove={() => (active = apps.length)}
            onclick={() => void searchWeb()}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d={SEARCH} /></svg>
            <span class="label">Search {engine} for “{text}”</span>
          </button>
        </li>
      {/if}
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
  .launcher.solid {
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
  button svg {
    flex: none;
    width: var(--size-icon-md);
    height: var(--size-icon-md);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
