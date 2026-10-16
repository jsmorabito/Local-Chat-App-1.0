<script lang="ts">
  import ChatView from "./components/ChatView.svelte";
  import Sidebar from "./components/Sidebar.svelte";
  import { href, parseRoute } from "./lib/router";
  import { applyTheme, loadTheme } from "./lib/theme";
  import Settings from "./routes/Settings.svelte";
  import StyleGuide from "./StyleGuide.svelte";

  applyTheme(loadTheme());

  let route = $state(parseRoute(location.hash));
  // Changing chatKey remounts the chat view, giving "New chat" a clean slate.
  let chatKey = $state(0);

  $effect(() => {
    const update = () => (route = parseRoute(location.hash));
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  });

  function newChat() {
    chatKey++;
    location.hash = href({ name: "chat" });
  }
</script>

{#if route.name === "settings"}
  <Settings section={route.section} />
{:else if route.name === "styleguide"}
  <StyleGuide />
{:else}
  <div class="shell">
    <Sidebar {route} onNewChat={newChat} />
    {#if route.name === "chat"}
      {#key chatKey + (route.chatId ?? "")}
        <ChatView chatId={route.chatId} />
      {/key}
    {:else}
      <main class="not-found">
        <h1>Page not found</h1>
        <p><a href={href({ name: "chat" })}>Go to chat</a></p>
      </main>
    {/if}
  </div>
{/if}

<style>
  :global(html),
  :global(body),
  :global(#app) {
    height: 100%;
  }
  .shell {
    display: grid;
    grid-template-columns: var(--size-sidebar) minmax(0, 1fr);
    height: 100%;
  }
  .not-found {
    padding: var(--space-8);
  }
  .not-found a {
    color: var(--color-accent);
  }
</style>
