<script lang="ts">
  // The launcher window: type, and the installed apps that match are listed under the box, with
  // system actions (shut down, log out, settings pages), and a last row that searches the web for
  // what you typed. Arrow keys move, Enter opens the
  // highlighted row, Esc closes the window.
  import { onMount } from "svelte";
  import {
    getSettings,
    launcherHide,
    launcherSetHeight,
    onLauncherShown,
    openApp,
    runSystemAction,
    searchApps,
    searchSystemActions,
    webOptions,
    webSearch,
    type AppEntry,
    type SystemAction,
  } from "../lib/backend";
  import { createScope } from "../lib/scope";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";
  import { hasIcon } from "../lib/icons";

  let query = $state("");
  /** The apps found for `answered`. */
  let apps = $state<AppEntry[]>([]);
  /** The system actions found for `answered`, shown after the apps. */
  let actions = $state<SystemAction[]>([]);
  /** The action waiting for a second Enter (one that ends your session). */
  let armed = $state<string | null>(null);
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
  const rows = $derived(apps.length + actions.length + (text ? 1 : 0));
  const current = $derived(Math.min(active, Math.max(rows - 1, 0)));

  async function search(value: string) {
    const turn = ++asked;
    if (!value) {
      apps = [];
      actions = [];
      answered = "";
      return;
    }
    try {
      // A desktop without system actions, or an old backend, still gets its apps.
      const [found, system] = await Promise.all([
        searchApps(value),
        searchSystemActions(value).catch(() => [] as SystemAction[]),
      ]);
      if (turn !== asked) return;
      apps = found;
      actions = system;
      answered = value;
    } catch (e) {
      if (turn !== asked) return;
      apps = [];
      actions = [];
      answered = value;
      problem = `Couldn't search apps: ${String(e)}`;
    }
  }

  function typed() {
    active = 0;
    armed = null;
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

  async function runAction(action: SystemAction | undefined) {
    if (!action) return;
    problem = null;
    // Shut down, restart and log out need a second Enter or click, so one stray key can't end the session.
    if (action.confirm && armed !== action.id) {
      armed = action.id;
      return;
    }
    armed = null;
    try {
      await runSystemAction(action.id);
      void launcherHide();
    } catch (e) {
      problem = `Couldn't ${action.name.toLowerCase()}: ${String(e)}`;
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
    if (current < apps.length) void launch(apps[current]);
    else if (current < apps.length + actions.length) void runAction(actions[current - apps.length]);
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
    query = "";
    apps = [];
    actions = [];
    armed = null;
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
    placeholder="Search apps and settings…"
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
            <AppIcon path={app.path} fallback="app-window" />
            <span class="label">{app.name}</span>
          </button>
        </li>
      {/each}
      {#each actions as action, n (action.id)}
        {@const row = apps.length + n}
        <li role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={row === current}
            class:active={row === current}
            tabindex="-1"
            onpointermove={() => (active = row)}
            onclick={() => void runAction(action)}
          >
            <Icon
              name={hasIcon(action.icon) ? action.icon : "settings"}
              size="var(--size-icon-md)"
            />
            <span class="label">{action.name}</span>
            {#if armed === action.id}
              <span class="confirm">Press Enter again to confirm</span>
            {/if}
          </button>
        </li>
      {/each}
      {#if text}
        <li role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={apps.length + actions.length === current}
            class:active={apps.length + actions.length === current}
            tabindex="-1"
            onpointermove={() => (active = apps.length + actions.length)}
            onclick={() => void searchWeb()}
          >
            <Icon name="search" size="var(--size-icon-md)" />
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
