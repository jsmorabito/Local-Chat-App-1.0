<script lang="ts">
  import ChatFolderSetup from "./components/ChatFolderSetup.svelte";
  import ChatView from "./components/ChatView.svelte";
  import Sidebar from "./components/Sidebar.svelte";
  import { href, parseRoute } from "./lib/router";
  import { getSettings } from "./lib/backend";
  import { applyTheme, loadTheme, saveTheme } from "./lib/theme";
  import Projects from "./routes/Projects.svelte";
  import Settings from "./routes/Settings.svelte";
  import StyleGuide from "./StyleGuide.svelte";

  // Paint with the last-known theme, then apply the one in the settings file.
  applyTheme(loadTheme());
  getSettings()
    .then(({ settings }) => {
      applyTheme(settings.theme);
      saveTheme(settings.theme);
    })
    .catch(() => {
      // The settings page shows load errors; the shell keeps working with the cached theme.
    });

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

<!-- Drag strip over the empty band under the traffic lights; columns pad down by the same height. -->
<div class="titlebar" data-tauri-drag-region></div>
<ChatFolderSetup />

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
    {:else if route.name === "projects"}
      <Projects project={route.project} />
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
  .titlebar {
    position: fixed;
    inset: var(--space-0) var(--space-0) auto;
    height: var(--size-titlebar);
  }
  .not-found {
    padding: var(--space-8);
  }
  .not-found a {
    color: var(--color-accent);
  }
</style>
