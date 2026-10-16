<script lang="ts">
  import { href, type Route } from "../lib/router";

  interface Props {
    route: Route;
    onNewChat: () => void;
  }
  let { route, onNewChat }: Props = $props();
</script>

<nav class="sidebar" aria-label="Chats">
  <div class="top">
    <span class="app-name">Local Chat</span>
    <button type="button" class="new-chat" onclick={onNewChat}>New chat</button>
  </div>

  <div class="chats">
    <!-- Chats from all libraries are listed here in task 3.1. -->
    <p class="empty">No chats yet.</p>
  </div>

  <div class="bottom">
    <a
      href={href({ name: "settings" })}
      aria-current={route.name === "settings" ? "page" : undefined}>Settings</a
    >
  </div>
</nav>

<style>
  .sidebar {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--color-bg-subtle);
    border-right: var(--border-width) solid var(--color-border);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
  }
  .app-name {
    font-weight: var(--font-weight-semibold);
  }
  .new-chat {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .new-chat:hover {
    background: var(--color-accent-hover);
  }
  .chats {
    flex: 1;
    overflow-y: auto;
    padding: var(--space-2) var(--space-4);
  }
  .empty {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-faint);
  }
  .bottom {
    padding: var(--space-3) var(--space-4);
    border-top: var(--border-width) solid var(--color-border);
  }
  .bottom a {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-decoration: none;
  }
  .bottom a[aria-current="page"],
  .bottom a:hover {
    color: var(--color-text);
  }
</style>
