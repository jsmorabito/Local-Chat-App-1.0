<script lang="ts">
  // Code: your Claude Code sessions, read from the files Claude Code keeps. You can read one here
  // and continue it in the Claude app or a terminal. Nothing here writes to those files.
  import Markdown from "../components/Markdown.svelte";
  import ToolGroup from "../components/ToolGroup.svelte";
  import Button from "../components/ui/Button.svelte";
  import EmptyState from "../components/ui/EmptyState.svelte";
  import TextField from "../components/ui/TextField.svelte";
  import {
    getSettings,
    listCodeChats,
    openCodeChat,
    readCodeChat,
    type CodeChatEntry,
    type CodeChatSummary,
    type CodeChatTarget,
  } from "../lib/backend";
  import { href } from "../lib/router";
  import { isMac } from "../lib/shortcuts";
  import { groupReply } from "../lib/toolSummary";

  /** How many messages one read returns (code_chats.rs). */
  const PAGE = 100;

  interface Props {
    /** The session being read, by id. */
    session?: string;
  }
  let { session }: Props = $props();

  // Experimental: off until turned on in Settings › General.
  let enabled = $state<boolean | null>(null);
  let items = $state<CodeChatSummary[]>([]);
  let listed = $state(false);
  let listError = $state<string | null>(null);
  let filter = $state("");

  let open = $state<CodeChatSummary | null>(null);
  let entries = $state<CodeChatEntry[]>([]);
  let start = $state(0);
  let readError = $state<string | null>(null);
  let openError = $state<string | null>(null);
  let loadingEarlier = $state(false);
  let thread: HTMLDivElement | undefined = $state();

  const shown = $derived.by(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => {
      const text = `${i.title} ${i.project} ${i.branch ?? ""}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  });

  async function loadList() {
    try {
      const { settings } = await getSettings();
      enabled = settings.experimental?.codeChats === true;
      if (!enabled) return;
      items = await listCodeChats();
      listError = null;
    } catch (e) {
      listError = String(e);
    } finally {
      listed = true;
    }
  }

  // Reading takes a moment, and you may have picked another session by the time it's done.
  let reading = 0;
  async function load(id: string) {
    const mine = ++reading;
    try {
      const found = await readCodeChat(id);
      if (mine !== reading) return;
      // Only follow the newest message if you were already there.
      const atEnd =
        !thread || open?.id !== id || thread.scrollHeight - thread.scrollTop <= thread.clientHeight;
      open = found.summary;
      entries = found.entries;
      start = found.start;
      readError = null;
      if (atEnd)
        requestAnimationFrame(() => {
          if (thread) thread.scrollTop = thread.scrollHeight;
        });
    } catch (e) {
      if (mine !== reading) return;
      open = null;
      entries = [];
      readError = String(e);
    }
  }

  async function earlier() {
    if (!open || loadingEarlier) return;
    const id = open.id;
    const mine = ++reading;
    loadingEarlier = true;
    try {
      const found = await readCodeChat(id, start);
      if (mine !== reading) return;
      // Keep your place: the new messages go above what you are reading.
      const fromEnd = thread ? thread.scrollHeight - thread.scrollTop : 0;
      entries = [...found.entries, ...entries];
      start = found.start;
      requestAnimationFrame(() => {
        if (thread) thread.scrollTop = thread.scrollHeight - fromEnd;
      });
    } catch (e) {
      readError = String(e);
    } finally {
      loadingEarlier = false;
    }
  }

  $effect(() => {
    void loadList();
  });
  $effect(() => {
    openError = null;
    if (enabled && session) void load(session);
    else {
      reading++;
      open = null;
      entries = [];
      readError = null;
    }
  });

  // A session goes on elsewhere while this page is in the background.
  function refresh() {
    void loadList();
    // Not while you've loaded earlier messages: reading again would drop them.
    if (enabled && session && entries.length <= PAGE) void load(session);
  }

  async function continueIn(target: CodeChatTarget) {
    if (!open) return;
    openError = null;
    try {
      await openCodeChat(open.id, target);
    } catch (e) {
      openError = String(e);
    }
  }

  const when = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : "";
</script>

<svelte:window onfocus={refresh} />

<main class="code">
  {#if enabled === false}
    <EmptyState title="The Code page is off">
      Turn it on in <a href={href({ name: "settings", section: "general" })}>Settings › General</a>,
      under Experimental.
    </EmptyState>
  {:else}
    <section class="side" aria-label="Sessions">
      <h1>Code</h1>
      <TextField bind:value={filter} placeholder="Filter by title or project" aria-label="Filter" />
      {#if listError}
        <p class="notice" role="alert">{listError}</p>
      {/if}
      {#if listed && !listError && items.length === 0}
        <EmptyState title="No sessions yet">Sessions you run in Claude Code show here.</EmptyState>
      {:else if listed && items.length > 0 && shown.length === 0}
        <p class="meta">Nothing matches.</p>
      {/if}
      <ul class="list">
        {#each shown as item (item.id)}
          <li>
            <a
              href={href({ name: "code", session: item.id })}
              aria-current={item.id === session ? "page" : undefined}
            >
              <span class="title">{item.title}</span>
              <span class="meta">{item.project} · {when(item.updated)}</span>
            </a>
          </li>
        {/each}
      </ul>
    </section>

    <section class="reader" aria-label="Session">
      {#if open}
        <header>
          <div class="about">
            <h2>{open.title}</h2>
            <p class="meta">
              <span title={open.folder}>{open.project}</span>
              {#if open.branch}· {open.branch}{/if}
              · {when(open.updated)}
            </p>
          </div>
          <div class="actions">
            {#if isMac()}
              <Button variant="primary" onclick={() => continueIn("desktop")}>Open in Claude</Button
              >
            {/if}
            <Button onclick={() => continueIn("terminal")}>Open in Terminal</Button>
          </div>
          {#if isMac() && open.fromTerminal}
            <p class="meta hint">
              This session started outside the Claude app. Opening it there adds it to Claude's
              sidebar.
            </p>
          {/if}
          {#if openError}<p class="notice" role="alert">{openError}</p>{/if}
        </header>
        <div class="thread autohide-scroll" bind:this={thread}>
          {#if start > 0}
            <Button size="sm" loading={loadingEarlier} onclick={earlier}>Load earlier</Button>
          {/if}
          {#each entries as entry, i (start + i)}
            {#if entry.role === "note"}
              <p class="meta note">
                {entry.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ")}
              </p>
            {:else}
              <article class={entry.role} aria-label={entry.role === "user" ? "You" : "Claude"}>
                {#each groupReply(entry.parts) as item (item.key)}
                  {#if item.kind === "text"}
                    <Markdown text={item.text} />
                  {:else}
                    <ToolGroup calls={item.calls} />
                  {/if}
                {/each}
              </article>
            {/if}
          {/each}
        </div>
      {:else if readError}
        <p class="notice" role="alert">{readError}</p>
      {:else if !session}
        <EmptyState title="Pick a session">
          You can read it here, then continue it in Claude or a terminal.
        </EmptyState>
      {/if}
    </section>
  {/if}
</main>

<style>
  .code {
    display: flex;
    min-width: 0;
    min-height: 0;
    padding-top: var(--size-titlebar);
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    flex: none;
    width: var(--size-sidebar);
    min-height: 0;
    padding: var(--space-4) var(--space-3);
    border-right: var(--border-width) solid var(--color-border);
  }
  h1 {
    margin: var(--space-0);
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
  }
  h2 {
    margin: var(--space-0);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }
  .list {
    flex: 1;
    min-height: 0;
    margin: var(--space-0);
    padding: var(--space-0);
    overflow-y: auto;
    list-style: none;
  }
  .list a {
    display: flex;
    flex-direction: column;
    padding: var(--space-2);
    border-radius: var(--radius-md);
    color: var(--color-text);
    text-decoration: none;
  }
  .list a:hover {
    background: var(--color-surface);
  }
  .list a[aria-current="page"] {
    background: var(--color-accent-subtle);
  }
  .title,
  .list .meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-size: var(--font-size-sm);
  }
  .meta {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .notice {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
  }
  .reader {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-4);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  /* The buttons move under the title once it would get narrower than this. */
  .about {
    flex: 1 1 var(--size-sidebar);
    min-width: 0;
  }
  .actions {
    display: flex;
    gap: var(--space-2);
  }
  .hint,
  header .notice {
    width: 100%;
  }
  .thread {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    flex: 1;
    min-height: 0;
    padding: var(--space-4);
    overflow-y: auto;
  }
  article {
    width: 100%;
    max-width: var(--size-content-max);
    min-width: 0;
    flex: none;
    overflow-wrap: anywhere;
  }
  article.user {
    padding: var(--space-2) var(--space-3);
    background: var(--color-surface);
    border-radius: var(--radius-md);
  }
  .note {
    text-align: center;
  }
</style>
