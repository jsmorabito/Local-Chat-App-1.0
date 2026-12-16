<script lang="ts">
  import ChatFolderSetup from "./components/ChatFolderSetup.svelte";
  import ChatView from "./components/ChatView.svelte";
  import Launcher from "./components/Launcher.svelte";
  import ActionWindow from "./components/ActionWindow.svelte";
  import FloatingChat from "./components/FloatingChat.svelte";
  import Sidebar from "./components/Sidebar.svelte";
  import { href, parseRoute } from "./lib/router";
  import { createScope } from "./lib/scope";
  import { openTab, showHome, sidePanel, closePanel } from "./lib/sidePanel.svelte";
  import SidePanel from "./components/SidePanel.svelte";
  import BrowserPane from "./components/BrowserPane.svelte";
  import UpdateDialog from "./components/UpdateDialog.svelte";
  import ToastHost from "./components/ui/Toast.svelte";
  import {
    browserPaneHide,
    checkForUpdate,
    getSettings,
    onArtifactCreated,
    onOpenChat,
    onOpenRoute,
    openInMainWindow,
    openRouteInMainWindow,
    type UpdateInfo,
  } from "./lib/backend";
  import { applyTheme, loadTheme, saveTheme } from "./lib/theme";
  import Artifacts from "./routes/Artifacts.svelte";
  import Projects from "./routes/Projects.svelte";
  import Settings from "./routes/Settings.svelte";
  import Dashboard from "./routes/Dashboard.svelte";
  import Skills from "./routes/Skills.svelte";
  import Schedules from "./routes/Schedules.svelte";
  import { startScheduler } from "./lib/scheduleRunner";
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

  /** A newer version found when the app started, shown once until you pick Later. */
  let found = $state<UpdateInfo | null>(null);
  const DISMISSED = "update-dismissed";
  $effect(() => {
    // Only the main window looks, and only if the setting is on. A version you said Later to
    // isn't offered again at startup (Help › Check for updates still finds it).
    if (smallWindowHash) return;
    let live = true;
    void getSettings()
      .then(async ({ settings }) => {
        if (!settings.checkUpdates) return;
        const info = await checkForUpdate();
        let dismissed: string | null = null;
        try {
          dismissed = localStorage.getItem(DISMISSED);
        } catch {
          // Offered again next time.
        }
        if (live && info.version && info.version !== dismissed) found = info;
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  });
  function laterForUpdate() {
    try {
      if (found?.version) localStorage.setItem(DISMISSED, found.version);
    } catch {
      // Offered again next time.
    }
    found = null;
  }

  let route = $state(parseRoute(location.hash));
  /** A small window's own page (the floating chat, the quick action window); null in the main
   * window. A small window never leaves it: anything else it's asked to show opens in the main
   * window instead. */
  const firstPage = parseRoute(location.hash).name;
  const smallWindowHash =
    firstPage === "quick" || firstPage === "action" || firstPage === "launcher"
      ? location.hash
      : null;
  // Changing chatKey remounts the chat view, giving "New chat" a clean slate.
  let chatKey = $state(0);

  // Scheduled tasks run from the main window only, while the app is open.
  $effect(() => {
    if (smallWindowHash) return;
    return startScheduler();
  });

  // The quick-chat panel asks the main window to show one of its chats. The event reaches every
  // window, so the small ones leave it to the main one.
  $effect(() => {
    if (smallWindowHash) return;
    const scope = createScope();
    const keep = scope.keep;
    keep(onOpenChat((key) => (location.hash = href({ name: "chat", chatId: key }))));
    // A small window's link to another page (a settings section).
    keep(
      onOpenRoute((hash) => {
        const target = parseRoute(hash);
        if (target.name !== "quick" && target.name !== "action" && target.name !== "launcher")
          location.hash = href(target);
      }),
    );
    // A page the assistant makes opens beside the chat it was made in, when you are looking at it.
    keep(
      onArtifactCreated((made) => {
        const here = parseRoute(location.hash);
        if (here.name === "chat" && here.chatId === made.chatKey) showArtifact(made);
      }),
    );
    return scope.dispose;
  });

  $effect(() => {
    const update = () => {
      const next = parseRoute(location.hash);
      if (smallWindowHash && next.name !== route.name) {
        // A link in a small window (a branch arrow, "Open Providers"): show it in the main
        // window, and stay on this page.
        const opening =
          next.name === "chat"
            ? openInMainWindow(next.chatId ?? null)
            : openRouteInMainWindow(href(next));
        void opening.catch(() => {});
        history.replaceState(null, "", smallWindowHash);
        return;
      }
      route = next;
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  });

  const COLLAPSE_KEY = "sidebar-collapsed";
  function loadCollapsed(): boolean {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === "1";
    } catch {
      return false;
    }
  }
  let collapsed = $state(loadCollapsed());
  /** The browser pane is open beside the chat. */
  let browserOpen = $state(false);
  /** The side panel (a page the assistant made, or its home) shares the browser's column. */
  const paneOpen = $derived(browserOpen || sidePanel.open);
  function showArtifact(made: { libraryId: string; path: string; title: string }) {
    stepBrowserAside();
    openTab(made, true);
  }
  /** The browser is a native view over the same column, so it steps aside. */
  function stepBrowserAside() {
    if (browserOpen) {
      browserOpen = false;
      void browserPaneHide().catch(() => {});
    }
  }
  function openSidePanel() {
    stepBrowserAside();
    showHome();
  }
  function openBrowser() {
    closePanel();
    browserOpen = true;
  }
  /** The pane's width in pixels, as you dragged it (the token's width until then). */
  let browserWidth = $state<number | null>(savedBrowserWidth());
  function savedBrowserWidth(): number | null {
    try {
      return Number(localStorage.getItem("browserPaneWidth")) || null;
    } catch {
      return null;
    }
  }
  function resizeBrowser(width: number) {
    browserWidth = Math.round(width);
    try {
      localStorage.setItem("browserPaneWidth", String(browserWidth));
    } catch {
      // The width just isn't remembered.
    }
  }
  // While collapsed, hovering the toggle (or the revealed sidebar) previews it as an overlay.
  let peek = $state(false);
  let peekTimer: ReturnType<typeof setTimeout> | undefined;

  function toggleSidebar() {
    collapsed = !collapsed;
    peek = false;
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
    } catch {
      // Not persisted; the sidebar still toggles for this session.
    }
  }
  function showPeek() {
    clearTimeout(peekTimer);
    if (collapsed) peek = true;
  }
  function hidePeek() {
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => (peek = false), 150);
  }

  function newChat() {
    chatKey++;
    location.hash = href({ name: "chat" });
  }
</script>

{#if route.name === "quick"}
  <!-- The floating chat's window: just the chat, on a see-through page. -->
  <FloatingChat />
{:else if route.name === "action"}
  <!-- The quick action window the talk key opens. -->
  <ActionWindow />
{:else if route.name === "launcher"}
  <!-- The launcher window its shortcut opens. -->
  <Launcher />
{:else}
  <!-- Drag strip over the empty band under the traffic lights; columns pad down by the same height. -->
  <div class="titlebar" data-tauri-drag-region></div>
  <ChatFolderSetup />
{/if}

<ToastHost />
{#if found}
  <UpdateDialog initial={found} onClose={laterForUpdate} />
{/if}

{#if route.name === "quick" || route.name === "action" || route.name === "launcher"}
  <!-- nothing else: the window above is everything -->
{:else if route.name === "settings"}
  <Settings section={route.section} item={route.item} />
{:else if route.name === "styleguide"}
  <StyleGuide />
{:else}
  <div
    class="shell"
    class:collapsed
    class:browser={paneOpen}
    style:--browser-width={browserWidth ? `${browserWidth}px` : undefined}
  >
    <button
      type="button"
      class="sidebar-toggle"
      aria-label={collapsed ? "Open sidebar" : "Collapse sidebar"}
      aria-expanded={!collapsed}
      onclick={toggleSidebar}
      onmouseenter={showPeek}
      onmouseleave={hidePeek}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M9 4v16" />
      </svg>
    </button>
    {#if !paneOpen}
      <button
        type="button"
        class="sidebar-toggle browser-toggle"
        aria-label="Open the side panel"
        title="Open the side panel"
        onclick={openSidePanel}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="M15 4v16" />
        </svg>
      </button>
    {/if}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="sidebar-slot"
      class:peek
      inert={collapsed && !peek}
      onmouseenter={showPeek}
      onmouseleave={hidePeek}
    >
      <Sidebar {route} onNewChat={newChat} />
    </div>
    {#if route.name === "chat"}
      {#key chatKey + (route.chatId ?? "")}
        <ChatView chatId={route.chatId} />
      {/key}
    {:else if route.name === "projects"}
      <Projects project={route.project} />
    {:else if route.name === "artifacts"}
      <Artifacts artifact={route.artifact} />
    {:else if route.name === "skills"}
      <Skills skill={route.skill} />
    {:else if route.name === "schedules"}
      <Schedules />
    {:else if route.name === "dashboard"}
      <Dashboard />
    {:else}
      <main class="not-found">
        <h1>Page not found</h1>
        <p><a href={href({ name: "chat" })}>Go to chat</a></p>
      </main>
    {/if}
    {#if sidePanel.open}
      <SidePanel
        chatKey={route.name === "chat" ? (route.chatId ?? null) : null}
        onresize={resizeBrowser}
        onbrowser={openBrowser}
      />
    {/if}
    <BrowserPane bind:open={browserOpen} onresize={resizeBrowser} />
  </div>
{/if}

<style>
  :global(html),
  :global(body),
  :global(#app) {
    height: 100%;
  }
  /* The floating panel's window is see-through around the rounded panel. */
  :global(html.quick-window),
  :global(html.quick-window body) {
    background: transparent;
  }
  .shell {
    display: grid;
    grid-template-columns: var(--size-sidebar) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    height: 100%;
  }
  .shell.collapsed {
    grid-template-columns: minmax(0, 1fr);
  }
  /* The browser pane takes a column on the right while it is open. */
  .shell.browser {
    grid-template-columns: var(--size-sidebar) minmax(0, 1fr) var(
        --browser-width,
        var(--size-browser-pane)
      );
  }
  .shell.browser.collapsed {
    grid-template-columns: minmax(0, 1fr) var(--browser-width, var(--size-browser-pane));
  }
  .sidebar-slot {
    min-width: 0;
    min-height: 0;
    height: 100%;
  }
  .collapsed .sidebar-slot {
    position: fixed;
    inset: var(--space-0) auto var(--space-0) var(--space-0);
    z-index: var(--z-popover);
    width: var(--size-sidebar);
    transform: translateX(-100%);
    transition: transform var(--duration-slide) ease;
    box-shadow: none;
  }
  .collapsed .sidebar-slot.peek {
    transform: translateX(0);
    box-shadow: var(--shadow-sidebar);
  }
  /* With the sidebar collapsed, the chat header shares its row with the traffic lights and the
     toggle, so its title starts after them. */
  .collapsed :global(.chat > header) {
    --chat-header-start: var(--size-chrome-clear);
  }
  .sidebar-toggle {
    position: fixed;
    top: calc((var(--size-titlebar) - var(--size-toggle)) / 2);
    left: var(--size-toggle-left);
    z-index: var(--z-chrome);
    display: grid;
    place-items: center;
    width: var(--size-toggle);
    height: var(--size-toggle);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  /* The same button on the right: it opens the browser pane. */
  .browser-toggle {
    left: auto;
    right: var(--space-4);
  }
  .sidebar-toggle:hover {
    color: var(--color-text);
    background: var(--color-surface);
  }
  .sidebar-toggle svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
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
