<script lang="ts">
  // The Mail widget on Home and the Dashboard: the latest threads in your Gmail inbox. It only
  // reads; opening a thread goes to Gmail in your browser.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import Button from "./ui/Button.svelte";
  import EmptyState from "./ui/EmptyState.svelte";
  import SegmentedControl from "./ui/SegmentedControl.svelte";
  import { listMcpServers, openLink, openRouteInMainWindow } from "../lib/backend";
  import { callTool, mapLimit, MAX_AT_ONCE, sourcesOf } from "../lib/connectorData";
  import { cardState } from "../lib/connect";
  import { keepShown, lastShown } from "../lib/homeCache";
  import { INBOX_URL, mailDate, parseThreads, threadIds, type MailThread } from "../lib/mail";

  const SHOWN = 20;
  /** How long, and how often, to wait for a connector that is still connecting. */
  const AGAIN_MS = 3000;
  const AGAIN_TIMES = 10;

  type Listed = MailThread & { key: string };
  /** What Home last showed under a filter. */
  const last = (filter: string) => lastShown<Listed[]>(`mail:${filter}`) ?? [];

  let show = $state("all");
  let threads = $state<Listed[]>(last("all"));
  /** Where Gmail stands when there is nothing to read from. */
  let where = $state<"ready" | "none" | "signed-out" | "connecting" | "down">("ready");
  let loading = $state(true);
  let error = $state<string | null>(null);
  /** Only the newest read may show what it found. */
  let reading = 0;

  let again: ReturnType<typeof setTimeout> | undefined;
  let waited = 0;

  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const lostSignIn = /auth(orization)? required|refresh token was rejected/i;

  /** Why there is nothing to read from. */
  async function standing(): Promise<typeof where> {
    const gmail = ((await listMcpServers().catch(() => null)) ?? []).filter((s) => {
      const name = s.name.toLowerCase();
      return s.enabled && name.includes("gmail") && !name.includes("github");
    });
    const states = gmail.map(cardState);
    if (states.includes("needs-sign-in")) return "signed-out";
    if (states.includes("connecting")) return "connecting";
    return gmail.length ? "down" : "none";
  }

  /** One account's threads. */
  async function read(connection: string, tool: string) {
    const search = (query: string, view: string) =>
      callTool(connection, tool, { query, view, pageSize: SHOWN });
    const unreadOnly = show === "unread";
    // The summary view gives each thread's latest message.
    const found = parseThreads(
      await search(unreadOnly ? "in:inbox is:unread" : "in:inbox", "THREAD_VIEW_SUMMARY"),
    );
    // An older message can be the unread one, so ask which threads have any.
    const unread = unreadOnly
      ? null
      : threadIds(await search("in:inbox is:unread", "THREAD_VIEW_IDS_ONLY"));
    return found.map((t) => ({
      ...t,
      key: `${connection}/${t.id}`,
      unread: unread ? t.unread || unread.has(t.id) : true,
    }));
  }

  async function load() {
    clearTimeout(again);
    const mine = ++reading;
    loading = true;
    try {
      const sources = (await sourcesOf()).filter((s) => s.tool === "search_threads");
      const failed: string[] = [];
      // One account failing mustn't hide the others. Each asks twice, so one at a time fewer.
      const found = await mapLimit(sources, MAX_AT_ONCE - 1, async (s) => {
        try {
          return await read(s.connection, s.tool);
        } catch (e) {
          const why = message(e);
          const reason = lostSignIn.test(why)
            ? "Gmail needs you to sign in again. Open Gmail settings to do it."
            : `Couldn't read your mail: ${why}`;
          failed.push(sources.length > 1 ? `${s.connection}: ${reason}` : reason);
          return [];
        }
      });
      // A refused call takes its tools away, so ask what is left to say.
      const next = sources.length && !failed.length ? "ready" : await standing();
      if (mine !== reading) return;
      // While Gmail is still connecting, what was here last time is better than a wait.
      if (next === "connecting" && threads.length && failed.length === 0 && waited < AGAIN_TIMES) {
        waited++;
        again = setTimeout(load, AGAIN_MS);
        return;
      }
      // One account that answered keeps its mail on show, whatever another needs.
      const answered = sources.length > failed.length;
      where = answered || (sources.length && next !== "signed-out") ? "ready" : next;
      threads = found.flat().sort((a, b) => b.at - a.at);
      error = failed.length ? failed.join(" ") : null;
      if (where === "ready" && !error) keepShown(`mail:${show}`, threads);
      // With no Gmail to read, old mail mustn't come back next time.
      if (where === "none" || where === "signed-out") {
        for (const filter of ["all", "unread"]) keepShown(`mail:${filter}`, []);
      }
      if (where === "connecting" && waited++ < AGAIN_TIMES) again = setTimeout(load, AGAIN_MS);
    } catch (e) {
      if (mine !== reading) return;
      error = `Couldn't read your mail: ${message(e)}`;
    } finally {
      if (mine === reading) loading = false;
    }
  }

  function pick() {
    threads = last(show);
    void load();
  }

  async function open(url: string) {
    try {
      await openLink(url);
    } catch (e) {
      error = `Couldn't open Gmail: ${String(e)}`;
    }
  }

  const setUp = () => void openRouteInMainWindow("#/settings/integrations/gmail");

  onMount(() => {
    void load();
    // Home stays loaded between openings, and mail arrives in the meantime.
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearTimeout(again);
      reading++;
    };
  });
</script>

<div class="mail-tile" role="group" aria-label="Mail">
  <div class="bar">
    <button type="button" class="name" onclick={() => open(INBOX_URL)}>
      Mail <Icon name="arrow-up-right" />
    </button>
    <span class="tools">
      {#if where === "ready"}
        <SegmentedControl
          bind:value={show}
          label="Which mail to show"
          options={[
            { value: "all", label: "All" },
            { value: "unread", label: "Unread" },
          ]}
          onchange={pick}
        />
      {/if}
      <button type="button" class="refresh" aria-label="Check mail" onclick={() => load()}>
        <Icon name="rotate-cw" />
      </button>
    </span>
  </div>

  <div class="scroll">
    {#if error}
      <div class="problem" role="alert">
        <p>{error}</p>
        <Button onclick={setUp}>Open Gmail settings</Button>
      </div>
    {/if}
    {#if where === "none"}
      <EmptyState title="Connect Gmail">
        See your inbox here. It only reads your mail.
        {#snippet action()}<Button onclick={setUp}>Set up Gmail</Button>{/snippet}
      </EmptyState>
    {:else if where === "signed-out"}
      <EmptyState title="Sign in to Gmail">
        Your sign-in is missing or has expired.
        {#snippet action()}<Button onclick={setUp}>Open Gmail settings</Button>{/snippet}
      </EmptyState>
    {:else if where === "down"}
      <EmptyState title="Gmail isn't connected">
        Reconnect it in its settings.
        {#snippet action()}<Button onclick={setUp}>Open Gmail settings</Button>{/snippet}
      </EmptyState>
    {:else if where === "connecting"}
      <p class="note">Connecting to Gmail…</p>
    {:else if threads.length}
      <ul>
        {#each threads as t (t.key)}
          <li>
            <button
              type="button"
              class="thread"
              class:unread={t.unread}
              onclick={() => open(t.url)}
            >
              <span class="top">
                {#if t.unread}<span class="dot" role="img" aria-label="Unread"></span>{/if}
                <span class="from">{t.from}</span>
                {#if t.count > 1}<span class="count">{t.count}</span>{/if}
                <span class="date">{mailDate(t.at)}</span>
              </span>
              <span class="subject">{t.subject}</span>
              <span class="snippet">{t.snippet}</span>
            </button>
          </li>
        {/each}
      </ul>
    {:else if loading}
      <p class="note">Checking mail…</p>
    {:else if !error}
      <p class="note">{show === "unread" ? "No unread mail." : "Your inbox is empty."}</p>
    {/if}
  </div>
</div>

<style>
  .mail-tile {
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
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
  }
  .tools {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }
  button.name,
  button.refresh,
  button.thread {
    background: transparent;
    border: none;
    cursor: pointer;
  }
  .name {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-0);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
  }
  .refresh {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--size-control);
    min-height: var(--size-control);
    padding: var(--space-0);
    color: var(--color-text-muted);
    border-radius: var(--radius-md);
  }
  .refresh:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .scroll {
    flex: 1;
    min-height: var(--space-0);
    overflow-y: auto;
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-0) var(--space-2) var(--space-2);
    list-style: none;
  }
  .thread {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    width: 100%;
    padding: var(--space-2);
    text-align: left;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    border-radius: var(--radius-md);
  }
  .thread:hover {
    background: var(--color-bg-subtle);
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .dot {
    flex: none;
    width: var(--size-status-dot);
    height: var(--size-status-dot);
    background: var(--color-accent);
    border-radius: var(--radius-full);
  }
  .from,
  .subject,
  .snippet {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .unread .from,
  .unread .subject {
    font-weight: var(--font-weight-medium);
  }
  .count,
  .date,
  .snippet {
    color: var(--color-text-muted);
  }
  .date {
    flex: none;
    margin-left: auto;
  }
  .note,
  .problem {
    margin: var(--space-0);
    padding: var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .problem p {
    margin: var(--space-0) var(--space-0) var(--space-2);
    overflow-wrap: anywhere;
  }
</style>
