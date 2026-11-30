<script lang="ts">
  import { onMount } from "svelte";
  import { CHATS_CHANGED, LIBRARIES_CHANGED, listChats, onChatFileChanged } from "../lib/backend";
  import { sidebarItems, type SidebarItem } from "../lib/chatList";
  import { watchApprovalChats } from "../lib/approvals";
  import { watchHeldChats } from "../lib/heldResults";
  import { recentChats, shortAge } from "../lib/recentChats";
  import { href } from "../lib/router";

  let items = $state<SidebarItem[]>([]);
  let approvals = $state(new Set<string>());
  let held = $state(new Set<string>());
  let now = $state(Date.now());
  const rows = $derived(recentChats(items, new Set([...approvals, ...held])));

  async function refresh() {
    try {
      items = sidebarItems(await listChats());
      now = Date.now();
    } catch {
      // The sidebar says what went wrong with the libraries; this list just stays empty.
    }
  }

  onMount(() => {
    void refresh();
    // Like the sidebar: the app's own changes, new libraries, edits made outside the app
    // (coalesced), and coming back to the window.
    window.addEventListener(CHATS_CHANGED, refresh);
    window.addEventListener(LIBRARIES_CHANGED, refresh);
    window.addEventListener("focus", refresh);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopWatching: (() => void) | undefined;
    let gone = false;
    void onChatFileChanged(() => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 200);
    }).then((stop) => (gone ? stop() : (stopWatching = stop)));
    // The ages ("5m") move on while the screen is open.
    const ticker = setInterval(() => (now = Date.now()), 60_000);
    const stopApprovals = watchApprovalChats((keys) => (approvals = keys));
    const stopHeld = watchHeldChats((keys) => (held = keys));
    return () => {
      gone = true;
      clearTimeout(timer);
      clearInterval(ticker);
      stopWatching?.();
      window.removeEventListener(CHATS_CHANGED, refresh);
      window.removeEventListener(LIBRARIES_CHANGED, refresh);
      window.removeEventListener("focus", refresh);
      stopApprovals();
      stopHeld();
    };
  });
</script>

{#if rows.length > 0}
  <nav class="recent" aria-label="Recent chats">
    <h2>Recent</h2>
    <ul>
      {#each rows as { item, waiting } (item.key)}
        <li>
          <a href={href({ name: "chat", chatId: item.key })}>
            <span class="title">{item.title}</span>
            {#if waiting}
              <span class="waiting">Waiting</span>
            {:else}
              <span class="age" title={new Date(item.updated).toLocaleString()}
                >{shortAge(item.updated, now)}</span
              >
            {/if}
          </a>
        </li>
      {/each}
    </ul>
  </nav>
{/if}

<style>
  /* Plain rows, like Linear's: the title, and how long ago on the right. */
  .recent {
    margin-top: var(--space-8);
  }
  h2 {
    margin: var(--space-0) var(--space-0) var(--space-1);
    padding: var(--space-0) var(--space-3);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-faint);
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  a {
    display: flex;
    align-items: baseline;
    gap: var(--space-4);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  a:hover,
  a:focus-visible {
    background: var(--color-bg-subtle);
  }
  .title {
    flex: 1;
    min-width: var(--space-0);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .age {
    color: var(--color-text-faint);
    font-variant-numeric: tabular-nums;
  }
  .waiting {
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-warning);
  }
</style>
