<script lang="ts">
  // The "Needs you" widget on Home and the Dashboard: what waits for your answer, the chats and
  // code chats that are working, and what has finished. It only points you there; you answer in
  // the chat itself.
  import { onMount } from "svelte";
  import ActivityDot from "./ActivityDot.svelte";
  import Icon from "./Icon.svelte";
  import { askWaiting, getSettings, listChats, onWaiting, type WaitingItem } from "../lib/backend";
  import { toItem } from "../lib/chatList";
  import {
    askedAt,
    codeChats,
    dismissQuestion,
    finishedAt,
    openChosen,
    seeCodeChat,
    watchCodeChats,
  } from "../lib/codeChats.svelte";
  import { finishedRuns, isSeen, markSeen, type FinishedRun } from "../lib/needsYou";
  import { href } from "../lib/router";
  import { createScope } from "../lib/scope";

  /** How often finished runs are looked for while the widget is open. */
  const AGAIN_MS = 30_000;
  /** A window that hasn't answered this long after being asked has gone. */
  const ANSWER_MS = 2_000;

  /** What each window said it has waiting. */
  let windows = $state<Record<string, WaitingItem[]>>({});
  let titles = $state<Record<string, string>>({});
  /** Every chat there is, once the list has been read. */
  let known = $state<Set<string> | null>(null);
  let runs = $state<FinishedRun[]>([]);
  let code = $state(false);
  let loaded = $state(false);
  let error = $state<string | null>(null);

  const chats = $derived(Object.values(windows).flat());
  const waiting = $derived(
    chats.flatMap((c) => (c.kind === "approval" || c.kind === "held" ? [c] : [])),
  );
  // Two windows can report the same chat, so each is listed once. A reply that asks for your
  // approval is still being written; it is listed as waiting.
  const working = $derived(
    [...new Set(chats.filter((c) => c.kind === "working").map((c) => c.chatKey))].filter(
      (key) => !waiting.some((w) => w.chatKey === key),
    ),
  );
  /** Counts dismissals, which are kept outside Svelte's state. */
  let dismissals = $state(0);
  const unseen = (id: string, at: number) => dismissals >= 0 && !isSeen(id, String(at));
  const replied = $derived.by(() => {
    const latest: Record<string, number> = {};
    for (const c of chats) {
      if (c.kind === "finished") latest[c.chatKey] = Math.max(c.at, latest[c.chatKey] ?? 0);
    }
    return (
      Object.entries(latest)
        .map(([chatKey, at]) => ({ chatKey, at }))
        // A chat that has since been deleted, renamed or moved has nowhere to go.
        .filter((c) => !known || known.has(c.chatKey))
        .filter((c) => !working.includes(c.chatKey) && unseen(`chat:${c.chatKey}`, c.at))
        .sort((a, b) => b.at - a.at)
    );
  });
  const listed = $derived(code ? codeChats.sessions : []);
  const sessions = $derived(listed.filter((s) => codeChats.status[s.id] === "waiting"));
  const busy = $derived(listed.filter((s) => codeChats.status[s.id] === "busy"));
  const asked = $derived(listed.filter((s) => askedAt(s.id) !== undefined));
  const done = $derived(
    listed
      .flatMap((s) => {
        const at = finishedAt(s.id);
        return at === undefined || askedAt(s.id) !== undefined ? [] : [{ ...s, at }];
      })
      .sort((a, b) => b.at - a.at),
  );
  const empty = $derived(
    !waiting.length &&
      !working.length &&
      !replied.length &&
      !sessions.length &&
      !busy.length &&
      !asked.length &&
      !done.length &&
      !runs.length,
  );

  /** A chat's name, or its file's name while the list isn't read. */
  const titleOf = (key: string) => titles[key] ?? key.split("/").at(-1)!.replace(/\.md$/i, "");

  async function loadChats() {
    try {
      const items = (await listChats()).chats.map(toItem);
      titles = Object.fromEntries(items.map((c) => [c.key, c.title]));
      known = new Set(items.map((c) => c.key));
    } catch {
      // The rows are then named after their files.
    }
  }

  async function load() {
    try {
      const [found, saved] = await Promise.all([finishedRuns(), getSettings(), loadChats()]);
      runs = found;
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

  function dismissFinished(id: string, at: number) {
    markSeen(id, String(at));
    dismissals++;
  }

  function dismiss(run: FinishedRun) {
    markSeen(run.slug, run.at);
    runs = runs.filter((r) => r.slug !== run.slug);
  }

  onMount(() => {
    const scope = createScope();
    /** The windows heard from since they were last asked. */
    let answered = new Set<string>();
    let dropping: ReturnType<typeof setTimeout> | undefined;
    // A window that was closed or reloaded can't take its rows back, so they're dropped here.
    function ask() {
      answered = new Set();
      void askWaiting();
      clearTimeout(dropping);
      dropping = setTimeout(() => {
        windows = Object.fromEntries(Object.entries(windows).filter(([w]) => answered.has(w)));
      }, ANSWER_MS);
    }
    const listening = onWaiting((w) => {
      answered.add(w.window);
      windows = { ...windows, [w.window]: w.items };
      // The message may be about a chat that is new, renamed or gone.
      if (w.items.some((i) => i.kind === "finished")) void loadChats();
    });
    scope.keep(listening);
    // Asked once the answers can be heard.
    void listening.then(ask).catch(() => {});
    void load();
    const timer = setInterval(() => {
      void load();
      ask();
    }, AGAIN_MS);
    const onFocus = () => {
      void load();
      ask();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      clearTimeout(dropping);
      window.removeEventListener("focus", onFocus);
      scope.dispose();
    };
  });
</script>

<section class="needs-tile" aria-label="Needs you">
  <div class="bar"><span class="name">Needs you</span></div>
  <div class="scroll">
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if code && codeChats.error}
      <p class="error" role="alert">Couldn't check your code chats: {codeChats.error}</p>
    {/if}
    <ul>
      {#each waiting as item, i (i)}
        <li>
          <a class="row" href={href({ name: "chat", chatId: item.chatKey })}>
            <span class="words">
              <span class="title">{titleOf(item.chatKey)}</span>
              <span class="why">
                {item.kind === "approval" ? "Waiting for your approval" : "Held a result for you"}:
                {item.tool}
              </span>
            </span>
            <ActivityDot state="waiting" />
          </a>
          <span class="no-dismiss"></span>
        </li>
      {/each}
      {#each sessions as session (session.id)}
        <li>
          <a
            class="row"
            href={href({ name: "code", session: session.id })}
            onclick={(e) => openChosen(e, session.id)}
          >
            <span class="words">
              <span class="title">{session.title}</span>
              <span class="why">Code chat waiting for you</span>
            </span>
            <ActivityDot state="waiting" />
          </a>
          <span class="no-dismiss"></span>
        </li>
      {/each}
      {#each asked as session (session.id)}
        <li>
          <a
            class="row"
            href={href({ name: "code", session: session.id })}
            onclick={(e) => openChosen(e, session.id)}
          >
            <span class="words">
              <span class="title">{session.title}</span>
              <span class="why">Code chat asked you a question</span>
            </span>
            <ActivityDot state="waiting" />
          </a>
          <button
            type="button"
            class="dismiss"
            aria-label={`Dismiss ${session.title}`}
            onclick={() => dismissQuestion(session.id)}
          >
            <Icon name="x" />
          </button>
        </li>
      {/each}
      {#each working as key (key)}
        <li>
          <a class="row" href={href({ name: "chat", chatId: key })}>
            <span class="words">
              <span class="title">{titleOf(key)}</span>
              <span class="why">Working</span>
            </span>
            <ActivityDot state="running" />
          </a>
          <span class="no-dismiss"></span>
        </li>
      {/each}
      {#each busy as session (session.id)}
        <li>
          <a
            class="row"
            href={href({ name: "code", session: session.id })}
            onclick={(e) => openChosen(e, session.id)}
          >
            <span class="words">
              <span class="title">{session.title}</span>
              <span class="why">Code chat working</span>
            </span>
            <ActivityDot state="running" />
          </a>
          <span class="no-dismiss"></span>
        </li>
      {/each}
      {#each replied as item (item.chatKey)}
        {@const id = `chat:${item.chatKey}`}
        <li>
          <a
            class="row"
            href={href({ name: "chat", chatId: item.chatKey })}
            onclick={() => dismissFinished(id, item.at)}
          >
            <span class="words">
              <span class="title">{titleOf(item.chatKey)}</span>
              <span class="why">Reply finished</span>
            </span>
            <ActivityDot state="finished" />
          </a>
          <button
            type="button"
            class="dismiss"
            aria-label={`Dismiss ${titleOf(item.chatKey)}`}
            onclick={() => dismissFinished(id, item.at)}
          >
            <Icon name="x" />
          </button>
        </li>
      {/each}
      {#each done as session (session.id)}
        <li>
          <a
            class="row"
            href={href({ name: "code", session: session.id })}
            onclick={(e) => openChosen(e, session.id)}
          >
            <span class="words">
              <span class="title">{session.title}</span>
              <span class="why">Code chat finished</span>
            </span>
            <ActivityDot state="finished" />
          </a>
          <button
            type="button"
            class="dismiss"
            aria-label={`Dismiss ${session.title}`}
            onclick={() => seeCodeChat(session.id)}
          >
            <Icon name="x" />
          </button>
        </li>
      {/each}
      {#each runs as run (run.slug)}
        <li>
          <a
            class="row"
            href={run.chat ? href({ name: "chat", chatId: run.chat }) : href({ name: "schedules" })}
            onclick={() => dismiss(run)}
          >
            <span class="words">
              <span class="title">{run.name}</span>
              <span class="why" class:failed={run.failed}>
                {run.failed ? "Scheduled run failed" : "Scheduled run finished"}
              </span>
            </span>
            {#if !run.failed}<ActivityDot state="finished" />{/if}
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
    {#if loaded && empty && !error && !(code && codeChats.error)}<p class="hint">
        Nothing needs you.
      </p>{/if}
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
    align-items: center;
    gap: var(--space-2);
    min-width: var(--space-0);
    padding: var(--space-2);
    color: var(--color-text);
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  .row:hover {
    background: var(--color-bg-subtle);
  }
  .words {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: var(--space-0);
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
  /* Keeps the dots in one line with those of rows you can dismiss. */
  .no-dismiss {
    flex: none;
    width: var(--size-control);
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
