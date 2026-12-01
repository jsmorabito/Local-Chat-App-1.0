<script lang="ts">
  // One widget on the Widgets page (docs/decisions.md D18). Until you've allowed the tools it
  // declares, only a card showing them is rendered, not the widget's page. After that its page
  // runs in a sandboxed iframe and can ask this component for data, nothing else.
  import { setWidgetGrants, widgetToolCall, type WidgetInfo } from "../lib/backend";
  import { createScope } from "../lib/scope";
  import { answer, parseRequest, themeVars, widgetUrl } from "../lib/widgetBridge";

  interface Props {
    widget: WidgetInfo;
    /** Called after the grants changed, so the page reloads the list. */
    onChange: () => void;
  }
  let { widget, onChange }: Props = $props();

  let frame = $state<HTMLIFrameElement>();
  let error = $state<string | null>(null);

  const allowed = $derived(widget.tools.every((t) => t.granted));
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
    const scope = createScope();

    const post = (message: unknown) => el.contentWindow?.postMessage(message, "*");
    // Only this widget's own frame is listened to, and which widget it is comes from here, never
    // from the message.
    const onMessage = (event: MessageEvent) => {
      if (event.source !== el.contentWindow) return;
      const request = parseRequest(event.data);
      if (!request) return;
      void answer(request, (connection, tool, args) =>
        widgetToolCall(id, connection, tool, args),
      ).then(post);
    };
    window.addEventListener("message", onMessage);
    scope.add(() => window.removeEventListener("message", onMessage));

    const sendTheme = () => post({ source: "local-chat-host", type: "theme", vars: themeVars() });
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

<section class="widget" aria-label={widget.name}>
  <header>
    <h2>{widget.name}</h2>
    {#if allowed && widget.tools.length > 0}
      <button type="button" class="quiet" onclick={() => void grant([])}>Remove access</button>
    {/if}
  </header>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if allowed}
    <iframe bind:this={frame} title={widget.name} {src} sandbox="allow-scripts"></iframe>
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
  iframe {
    width: 100%;
    height: var(--size-widget-height);
    border: 0;
    border-radius: var(--radius-md);
    background: var(--color-bg);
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
