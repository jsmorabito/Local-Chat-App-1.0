<script lang="ts">
  // One widget on the Widgets page (docs/decisions.md D18). Until you've allowed the tools it
  // declares, only a card showing them is rendered, not the widget's page. After that its page
  // runs in a sandboxed iframe and can ask this component for data, nothing else.
  import {
    listMcpServers,
    type McpServer,
    setWidgetGrants,
    setWidgetPromptHidden,
    widgetToolCall,
    type WidgetInfo,
    escapeHome,
  } from "../lib/backend";
  import { CONNECTOR_CATALOG, type CatalogEntry } from "../lib/connectorCatalog";
  import { ADD_CUSTOM_ID, integrationForConnection } from "../lib/integrations";
  import { keepShown, lastShown } from "../lib/homeCache";
  import { href } from "../lib/router";
  import { createScope } from "../lib/scope";
  import {
    answer,
    isEscape,
    parseCachedRequest,
    parseRequest,
    parseStoreRequest,
    parseToolsRequest,
    storeReply,
    themeScheme,
    themeVars,
    toolsReply,
    widgetUrl,
  } from "../lib/widgetBridge";
  import ConnectCard from "./ConnectCard.svelte";

  interface Props {
    widget: WidgetInfo;
    /** Called after the grants changed, so the page reloads the list. */
    onChange: () => void;
    /** Fill the space it's given (a Dashboard tile) instead of a set height. */
    fill?: boolean;
  }
  let { widget, onChange, fill = false }: Props = $props();

  let frame = $state<HTMLIFrameElement>();
  /** Saved connectors, to send Connect to the page of one that isn't in the catalog. */
  let servers = $state<McpServer[]>([]);
  $effect(() => {
    void listMcpServers()
      .then((found) => (servers = found ?? []))
      .catch(() => {});
  });
  let error = $state<string | null>(null);

  const allowed = $derived(widget.tools.every((t) => t.granted));
  /** Connectors the widget needs that aren't set up (or aren't connected) right now. */
  const missing = $derived([
    ...new Set(widget.tools.filter((t) => !t.available).map((t) => t.connection)),
  ]);
  const HIDE_HINT = "Hide this. You can turn it back on in Settings › Widgets.";

  /** Whether the user hid the Connect card for a connector (all of the widget's tools on it). */
  const isHidden = (connection: string) =>
    widget.tools.filter((t) => t.connection === connection).every((t) => t.promptHidden === true);
  /** The Connect cards shown, and the connectors whose card was hidden. */
  const prompts = $derived(missing.filter((c) => !isHidden(c)));
  const hidden = $derived(missing.filter(isHidden));

  async function setHidden(connections: string[], on: boolean) {
    try {
      for (const connection of connections) await setWidgetPromptHidden(widget.id, connection, on);
      error = null;
      onChange();
    } catch (e) {
      error = String(e);
    }
  }
  /**
   * The widget has something to show: it needs no connector, or at least one is there. One that
   * isn't connected yet gets its own Connect card, and the widget says what's missing itself.
   */
  const usable = $derived(widget.tools.length === 0 || widget.tools.some((t) => t.available));
  /**
   * Changes when a connector becomes (or stops being) available. The widget's page asks which
   * are available as it loads, so it loads again when that changes, and never before the new
   * answer is here.
   */
  const availability = $derived(widget.tools.map((t) => (t.available ? "1" : "0")).join(""));

  /**
   * The catalog's entry for a connection, if the app knows the service. "Linear" is Linear;
   * "Linear (Fielder)" is a second Linear for another workspace, connected under that name.
   */
  function catalogFor(connection: string): CatalogEntry | undefined {
    const wanted = connection.trim().toLowerCase();
    const exact = CONNECTOR_CATALOG.find((e) => e.id === wanted || e.name.toLowerCase() === wanted);
    if (exact) return exact;
    const base = CONNECTOR_CATALOG.find((e) => {
      const n = e.name.toLowerCase();
      return wanted.startsWith(n) && /^[\s(\-–:]/.test(wanted.slice(n.length));
    });
    return base ? { ...base, instance: connection.trim() } : undefined;
  }

  function connected() {
    onChange();
  }
  const src = $derived(widgetUrl(widget.id, widget.entry));

  async function grant(tools: WidgetInfo["tools"]) {
    try {
      await setWidgetGrants(
        widget.id,
        tools.map(({ connection, tool }) => ({ connection, tool })),
      );
      error = null;
      onChange();
    } catch (e) {
      error = String(e);
    }
  }

  $effect(() => {
    if (!allowed || !frame) return;
    const el = frame;
    const id = widget.id;
    const tools = widget.tools;
    const scope = createScope();

    /** The tools the page asked for last answers from: only their answers are kept. */
    const keeping = new Set<string>();
    const toolOf = (c: { connection: string; tool: string }) =>
      JSON.stringify([c.connection, c.tool]);
    const answerOf = (c: { connection: string; tool: string; args?: unknown }) =>
      `widget:${id}:${JSON.stringify([c.connection, c.tool, c.args ?? {}])}`;

    const post = (message: unknown) => el.contentWindow?.postMessage(message, "*");
    // Only this widget's own frame is listened to, and which widget it is comes from here, never
    // from the message.
    const onMessage = (event: MessageEvent) => {
      if (event.source !== el.contentWindow) return;
      const request = parseRequest(event.data);
      if (request) {
        void answer(request, (connection, tool, args) =>
          widgetToolCall(id, connection, tool, args),
        ).then((reply) => {
          if (reply.type === "result" && reply.ok && keeping.has(toolOf(request))) {
            keepShown(answerOf(request), reply.result);
          }
          post(reply);
        });
        return;
      }
      const wanted = parseCachedRequest(event.data);
      if (wanted) {
        // Access you took back covers what was answered before, too.
        const granted = tools.some(
          (t) => t.granted && t.connection === wanted.connection && t.tool === wanted.tool,
        );
        if (granted) keeping.add(toolOf(wanted));
        const last = granted ? lastShown<string>(answerOf(wanted)) : null;
        post({
          source: "local-chat-host",
          type: "result",
          id: wanted.id,
          ok: true,
          result: last ?? "",
        });
        return;
      }
      if (isEscape(event.data)) void escapeHome();
      const asking = parseToolsRequest(event.data);
      if (asking) post(toolsReply(asking, tools));
      const storing = parseStoreRequest(event.data);
      if (storing) post(storeReply(storing, id, localStorage));
    };
    window.addEventListener("message", onMessage);
    scope.add(() => window.removeEventListener("message", onMessage));

    const sendTheme = () =>
      post({ source: "local-chat-host", type: "theme", vars: themeVars(), scheme: themeScheme() });
    el.addEventListener("load", sendTheme);
    scope.add(() => el.removeEventListener("load", sendTheme));
    const watcher = new MutationObserver(sendTheme);
    watcher.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    scope.add(() => watcher.disconnect());
    if (typeof matchMedia === "function") {
      const dark = matchMedia("(prefers-color-scheme: dark)");
      dark.addEventListener("change", sendTheme);
      scope.add(() => dark.removeEventListener("change", sendTheme));
    }

    return scope.dispose;
  });
</script>

<section class="widget" class:fill aria-label={widget.name}>
  <header>
    <h2>{widget.name}</h2>
    <div class="header-actions">
      {#if hidden.length > 0 && usable}
        <button
          type="button"
          class="quiet"
          title="Show the Connect cards you hid. They can also be turned back on in Settings › Widgets."
          onclick={() => void setHidden(hidden, false)}
          >Show hidden prompts ({hidden.length})</button
        >
      {/if}
      {#if allowed && widget.tools.length > 0}
        <button type="button" class="quiet" onclick={() => void grant([])}>Remove access</button>
      {/if}
    </div>
  </header>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#each prompts as connection (connection)}
    {@const entry = catalogFor(connection)}
    <div class="connect">
      {#if entry}
        <ConnectCard
          offer={{ entry, reason: null }}
          dismissible={false}
          onConnected={connected}
          onHide={() => void setHidden([connection], true)}
          hideHint={HIDE_HINT}
        />
      {:else}
        <p>{connection} isn't connected. {widget.name} needs it to show anything.</p>
        <a
          class="button primary"
          href={href({
            name: "settings",
            section: "integrations",
            item: (integrationForConnection(connection, servers) ?? { id: ADD_CUSTOM_ID }).id,
          })}>Connect</a
        >
        <button
          type="button"
          class="quiet hide"
          aria-label="Hide this prompt"
          title={HIDE_HINT}
          onclick={() => void setHidden([connection], true)}>Hide this prompt</button
        >
      {/if}
    </div>
  {/each}
  {#if !usable && prompts.length === 0 && hidden.length > 0}
    <p class="muted">
      {widget.name} has nothing to show until {hidden.join(" or ")} is connected.
      <button type="button" class="quiet" onclick={() => void setHidden(hidden, false)}
        >Show the prompt{hidden.length > 1 ? "s" : ""}</button
      >
    </p>
  {/if}

  {#if allowed}
    <!-- With none of its connectors the widget has nothing to show, so only Connect cards are. -->
    {#if usable}
      {#key availability}
        <iframe bind:this={frame} title={widget.name} {src} sandbox="allow-scripts"></iframe>
      {/key}
    {/if}
  {:else}
    <div class="ask">
      <p>
        <strong>{widget.name}</strong> wants to run these tools without asking you each time. It can choose
        what to send them, so only allow tools you'd be happy to have it use.
      </p>
      <ul>
        {#each widget.tools as t (t.connection + "/" + t.tool)}
          <li>
            <code>{t.tool}</code> on <code>{t.connection}</code>
            {#if !t.available}<span class="muted">(not connected right now)</span>{/if}
          </li>
        {/each}
      </ul>
      <button type="button" class="primary" onclick={() => void grant(widget.tools)}>
        Allow these tools
      </button>
    </div>
  {/if}
</section>

<style>
  .widget {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  h2 {
    margin: 0;
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
  }
  /* On the Dashboard the tile sets the size: the page takes what's left under the title. */
  .widget.fill {
    height: 100%;
    min-height: var(--space-0);
    overflow: auto;
  }
  .widget.fill iframe {
    flex: 1;
    height: auto;
    min-height: var(--space-0);
  }
  iframe {
    width: 100%;
    height: var(--size-widget-height);
    border: 0;
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }
  .header-actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  button.hide {
    align-self: flex-start;
  }
  .connect {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    font-size: var(--font-size-sm);
  }
  .connect p {
    margin: var(--space-0);
  }
  .button {
    display: inline-flex;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
    text-decoration: none;
  }
  .button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
  }
  .button.primary:hover {
    background: var(--color-accent-hover);
  }
  .ask {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-3);
    font-size: var(--font-size-sm);
  }
  .ask p,
  .ask ul {
    margin: 0;
  }
  .ask ul {
    padding-left: var(--space-5);
  }
  .muted {
    color: var(--color-text-muted);
  }
  .error {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  button {
    padding: var(--space-2) var(--space-3);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-md);
    font: inherit;
    font-size: var(--font-size-sm);
    cursor: pointer;
  }
  button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
  button.primary:hover {
    background: var(--color-accent-hover);
  }
  button.quiet {
    color: var(--color-text-muted);
    background: transparent;
    border-color: transparent;
  }
</style>
