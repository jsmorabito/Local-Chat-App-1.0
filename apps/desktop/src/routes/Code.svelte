<script lang="ts">
  // One Claude Code session, read from the file Claude Code keeps, or with none picked, the place
  // to start a new one. The sessions are listed in the sidebar. Nothing here writes to those files.
  import Markdown from "../components/Markdown.svelte";
  import ToolGroup from "../components/ToolGroup.svelte";
  import Button from "../components/ui/Button.svelte";
  import EmptyState from "../components/ui/EmptyState.svelte";
  import { codeChats, seeCodeChat, watchCodeChats } from "../lib/codeChats.svelte";
  import { isAway } from "../lib/activity";
  import {
    getSettings,
    newCodeChat,
    pickConnectionFolder,
    openCodeChat,
    readCodeChat,
    type CodeChatEntry,
    type CodeChatSummary,
    type CodeChatTarget,
  } from "../lib/backend";
  import { href } from "../lib/router";
  import { isMac } from "../lib/shortcuts";
  import { groupReply } from "../lib/toolSummary";
  import { untrack } from "svelte";

  /** How far from the bottom still counts as there: a scroll position can be a fraction. */
  const AT_END_SLACK = 8;

  interface Props {
    /** The session being read, by id. */
    session?: string;
  }
  let { session }: Props = $props();

  // Experimental: off until turned on in Settings › General.
  let enabled = $state<boolean | null>(null);
  let open = $state<CodeChatSummary | null>(null);
  let entries = $state<CodeChatEntry[]>([]);
  let start = $state(0);
  let readError = $state<string | null>(null);
  let openError = $state<string | null>(null);
  let loadingEarlier = $state(false);
  let thread: HTMLDivElement | undefined = $state();

  async function loadEnabled() {
    try {
      const { settings } = await getSettings();
      enabled = settings.experimental?.codeChats === true;
    } catch (e) {
      readError = String(e);
    }
  }

  // Folders you've worked in, latest first, for starting a new session.
  const RECENT = 8;
  const recent = $derived(
    [...new Set(codeChats.sessions.map((s) => s.folder).filter(Boolean))].slice(0, RECENT),
  );
  let folder = $state("");
  let startError = $state<string | null>(null);

  async function chooseFolder() {
    const picked = await pickConnectionFolder("Choose a folder for the new session");
    if (picked) folder = picked;
  }

  async function startNew(target: CodeChatTarget) {
    startError = null;
    try {
      await newCodeChat(folder, target);
    } catch (e) {
      startError = String(e);
    }
  }

  const status = $derived(open ? codeChats.status[open.id] : undefined);
  const statusWords = { busy: "Working", waiting: "Waiting for you", idle: "Open" };

  // Reading takes a moment, and you may have picked another session by the time it's done.
  let reading = 0;
  async function load(id: string) {
    const mine = ++reading;
    try {
      const found = await readCodeChat(id);
      if (mine !== reading) return;
      // Only follow the newest message if you were already there.
      const atEnd =
        !thread ||
        open?.id !== id ||
        thread.scrollHeight - thread.scrollTop - thread.clientHeight <= AT_END_SLACK;
      // Keep the earlier messages you loaded, as long as the newest ones still join on to them.
      const kept = found.start - start;
      if (open?.id === id && kept > 0 && kept <= entries.length) {
        entries = [...entries.slice(0, kept), ...found.entries];
      } else {
        entries = found.entries;
        start = found.start;
      }
      open = found.summary;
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
    void loadEnabled();
  });
  $effect(() => {
    if (enabled) return watchCodeChats();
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

  // A session goes on elsewhere: read it again while it is working, when it stops, and when you
  // come back. Not while earlier messages are on their way, which reading again would discard.
  const FOLLOW_MS = 5000;
  function refresh() {
    if (enabled && session && !loadingEarlier) void load(session);
  }
  // A session you have open here has been seen.
  function see() {
    const id = session;
    if (id && !isAway()) untrack(() => seeCodeChat(id));
  }
  $effect(() => {
    if (session && codeChats.finished[session]) see();
  });
  let before: string | undefined;
  $effect(() => {
    const now = session ? codeChats.status[session] : undefined;
    const stopped = before === "busy" && now !== "busy";
    before = now;
    if (stopped) untrack(refresh);
    if (now !== "busy") return;
    const timer = setInterval(refresh, FOLLOW_MS);
    return () => clearInterval(timer);
  });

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

<svelte:window
  onfocus={() => {
    refresh();
    see();
  }}
/>

<main class="code">
  {#if enabled === false}
    <EmptyState title="The Code page is off">
      Turn it on in <a href={href({ name: "settings", section: "general" })}>Settings › General</a>,
      under Experimental.
    </EmptyState>
  {:else}
    <section class="reader" aria-label="Session">
      {#if open}
        <header>
          <div class="about">
            <h2>{open.title}</h2>
            <p class="meta">
              <span title={open.folder}>{open.project}</span>
              {#if open.branch}· {open.branch}{/if}
              · {when(open.updated)}
              {#if status}· {statusWords[status]}{/if}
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
        <div class="new">
          <h1>New code chat</h1>
          <p class="meta">
            Pick a folder, then start Claude Code there. To read an earlier session, pick it in the
            sidebar.
          </p>
          {#if recent.length > 0}
            <ul class="folders" aria-label="Recent folders">
              {#each recent as path (path)}
                <li>
                  <button
                    type="button"
                    aria-pressed={folder === path}
                    onclick={() => (folder = path)}>{path}</button
                  >
                </li>
              {/each}
            </ul>
          {/if}
          <div class="actions">
            <Button onclick={chooseFolder}>Choose a folder…</Button>
          </div>
          {#if folder}
            <p class="meta">Start in <code>{folder}</code></p>
            <div class="actions">
              {#if isMac()}
                <Button variant="primary" onclick={() => startNew("desktop")}
                  >Start in Claude</Button
                >
              {/if}
              <Button onclick={() => startNew("terminal")}>Start in Terminal</Button>
            </div>
          {/if}
          {#if startError}<p class="notice" role="alert">{startError}</p>{/if}
        </div>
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
  .new {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    width: 100%;
    max-width: var(--size-content-max);
    margin: var(--space-0) auto;
    padding: var(--space-8) var(--space-4);
    overflow-y: auto;
  }
  h1 {
    margin: var(--space-0);
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
  }
  .folders {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .folders button {
    width: 100%;
    padding: var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    overflow-wrap: anywhere;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .folders button:hover {
    background: var(--color-surface);
  }
  .folders button[aria-pressed="true"] {
    background: var(--color-accent-subtle);
  }
  h2 {
    margin: var(--space-0);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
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
