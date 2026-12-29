<script lang="ts">
  // The "Needs you" widget on Home and the Dashboard: replies waiting for your approval, held
  // results, code chats waiting for you and scheduled runs that have finished. It only points you
  // there; you answer in the chat itself.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import { askWaiting, getSettings, listChats, onWaiting, type WaitingItem } from "../lib/backend";
  import { toItem } from "../lib/chatList";
  import { codeChats, watchCodeChats } from "../lib/codeChats.svelte";
  import { finishedRuns, markSeen, type FinishedRun } from "../lib/needsYou";
  import { href } from "../lib/router";
  import { createScope } from "../lib/scope";

  /** How often finished runs are looked for while the widget is open. */
  const AGAIN_MS = 30_000;

  /** What each window said it has waiting. */
  let windows = $state<Record<string, WaitingItem[]>>({});
  let titles = $state<Record<string, string>>({});
  let runs = $state<FinishedRun[]>([]);
  let code = $state(false);
  let loaded = $state(false);
  let error = $state<string | null>(null);

  const waiting = $derived(Object.values(windows).flat());
  const sessions = $derived(
    code ? codeChats.sessions.filter((s) => codeChats.status[s.id] === "waiting") : [],
  );
  const empty = $derived(!waiting.length && !sessions.length && !runs.length);

  /** A chat's name, or its file's name while the list isn't read. */
  const titleOf = (key: string) => titles[key] ?? key.split("/").at(-1)!.replace(/\.md$/i, "");

  async function load() {
    try {
      const [found, list, saved] = await Promise.all([
        finishedRuns(),
        listChats().catch(() => ({ chats: [] })),
        getSettings(),
      ]);
      runs = found;
      titles = Object.fromEntries(list.chats.map(toItem).map((c) => [c.key, c.title]));
      code = saved.settings.experimental?.codeChats === true;
      error = null;
    } catch (e) {
      error = `Couldn't check what needs you: ${String(e)}`;
    } finally {
      loaded = true;
    }
  }

  // Code chats are only read while they are turned on.
  $effect(() => {
    if (code) return watchCodeChats();
  });

  function dismiss(run: FinishedRun) {
    markSeen(run);
    runs = runs.filter((r) => r.slug !== run.slug);
  }

  onMount(() => {
    const scope = createScope();
    const listening = onWaiting((w) => (windows = { ...windows, [w.window]: w.items }));
    scope.keep(listening);
    // Asked once the answers can be heard.
    void listening.then(askWaiting).catch(() => {});
    void load();
    const timer = setInterval(() => void load(), AGAIN_MS);
    const onFocus = () => {
      void load();
      void askWaiting();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      scope.dispose();
    };
  });
</script>

<section class="needs-tile" aria-label="Needs you">
  <div class="bar"><span class="name">Needs you</span></div>
  <div class="scroll">
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <ul>
      {#each waiting as item, i (i)}
        <li>
          <a class="row" href={href({ name: "chat", chatId: item.chatKey })}>
            <span class="title">{titleOf(item.chatKey)}</span>
            <span class="why">
              {item.kind === "approval" ? "Waiting for your approval" : "Held a result for you"}:
              {item.tool}
            </span>
          </a>
        </li>
      {/each}
      {#each sessions as session (session.id)}
        <li>
          <a class="row" href={href({ name: "code", session: session.id })}>
            <span class="title">{session.title}</span>
            <span class="why">Code chat waiting for you</span>
          </a>
        </li>
      {/each}
      {#each runs as run (run.slug)}
        <li>
          <a
            class="row"
            href={run.chat ? href({ name: "chat", chatId: run.chat }) : href({ name: "schedules" })}
            onclick={() => dismiss(run)}
          >
            <span class="title">{run.name}</span>
            <span class="why" class:failed={run.failed}>
              {run.failed ? "Scheduled run failed" : "Scheduled run finished"}
            </span>
          </a>
          <button
            type="button"
            class="dismiss"
            aria-label={`Dismiss ${run.name}`}
            onclick={() => dismiss(run)}
          >
            <Icon name="x" />
          </button>
        </li>
      {/each}
    </ul>
    {#if loaded && empty && !error}<p class="hint">Nothing needs you.</p>{/if}
  </div>
</section>

<style>
  .needs-tile {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
    overflow: hidden;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
  }
  .bar {
    flex: none;
    padding: var(--space-2) var(--space-3);
  }
  .name {
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
  }
  .scroll {
    flex: 1;
    min-height: var(--space-0);
    padding: var(--space-0) var(--space-2) var(--space-2);
    overflow-y: auto;
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .row {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: var(--space-0);
    padding: var(--space-2);
    color: var(--color-text);
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  .row:hover {
    background: var(--color-bg-subtle);
  }
  .title,
  .why {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-size: var(--font-size-sm);
  }
  .why {
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .why.failed,
  .error {
    color: var(--color-danger);
  }
  .dismiss {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    min-width: var(--size-control);
    min-height: var(--size-control);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .dismiss:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .hint,
  .error {
    margin: var(--space-0);
    padding: var(--space-2);
    font-size: var(--font-size-sm);
  }
  .hint {
    color: var(--color-text-muted);
  }
</style>
