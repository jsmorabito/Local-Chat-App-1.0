<script lang="ts">
  // Settings › Connectors › Widgets: the widgets installed in the app's config folder, and which
  // connector tools each may run without asking (docs/decisions.md D18). The widgets themselves
  // are shown on the Widgets page; this is where access is given and taken back.
  import {
    listWidgets,
    setWidgetGrants,
    setWidgetPromptHidden,
    type WidgetInfo,
    type WidgetTool,
  } from "../lib/backend";
  import { href } from "../lib/router";

  interface Props {
    /** Asked to take you to connecting this connector (Connectors › Discover). */
    onConnect?: (connection: string) => void;
  }
  let { onConnect }: Props = $props();

  let widgets = $state<WidgetInfo[]>([]);
  let problems = $state<string[]>([]);
  let loaded = $state(false);
  let error = $state<string | null>(null);
  let busy = $state(false);
  /**
   * Bumped after a failed save. A ticked box whose saved value never changed isn't touched by a
   * reload, so the list is drawn again to put it back.
   */
  let redraw = $state(0);

  async function reload() {
    try {
      const list = await listWidgets();
      widgets = list.widgets;
      problems = list.problems;
      error = null;
    } catch (e) {
      error = `Couldn't load widgets: ${String(e)}`;
    } finally {
      loaded = true;
    }
  }
  $effect(() => {
    void reload();
  });

  /** Saves the tools that should be allowed for a widget, then reads the list again. */
  async function allow(widget: WidgetInfo, tools: WidgetTool[]) {
    busy = true;
    try {
      await setWidgetGrants(
        widget.id,
        tools.map(({ connection, tool }) => ({ connection, tool })),
      );
      await reload();
    } catch (e) {
      const message = String(e);
      // The box you clicked is ticked on screen but nothing was saved: show what is.
      await reload();
      redraw += 1;
      error = message;
    } finally {
      busy = false;
    }
  }

  /** Hides or shows the widget's Connect card for a connector, then reads the list again. */
  async function setHidden(widget: WidgetInfo, connection: string, hidden: boolean) {
    busy = true;
    try {
      await setWidgetPromptHidden(widget.id, connection, hidden);
      await reload();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }

  function toggle(widget: WidgetInfo, tool: WidgetTool, on: boolean) {
    void allow(
      widget,
      widget.tools.filter((t) => (t === tool ? on : t.granted)),
    );
  }
</script>

<p class="hint">
  Widgets are small pages that live in the <code>widgets</code> folder in the app's config folder. Each
  can run only the connector tools you allow here, and nothing else.
</p>

{#if error}<p class="notice" role="alert">{error}</p>{/if}
{#each problems as problem (problem)}
  <p class="hint" role="status">{problem}</p>
{/each}

{#key redraw}
  <ul class="widgets" aria-label="Widgets">
    {#each widgets as widget (widget.id)}
      <li>
        <div class="head">
          <div>
            <strong>{widget.name}</strong>
            {#if widget.version}<span class="meta">v{widget.version}</span>{/if}
          </div>
          <div class="actions">
            <a href={href({ name: "dashboard" })}>Open Dashboard</a>
            <button
              type="button"
              disabled={busy || !widget.tools.some((t) => t.granted)}
              onclick={() => void allow(widget, [])}>Remove all access</button
            >
          </div>
        </div>
        {#if widget.tools.length === 0}
          <p class="meta">It doesn't use any connector tools.</p>
        {:else}
          <ul class="tools" aria-label={`Tools for ${widget.name}`}>
            {#each widget.tools as t (t.connection + "/" + t.tool)}
              <li>
                <label>
                  <input
                    type="checkbox"
                    checked={t.granted}
                    disabled={busy}
                    aria-label={`${t.tool} on ${t.connection}`}
                    onchange={(e) => toggle(widget, t, e.currentTarget.checked)}
                  />
                  <code>{t.tool}</code> on <strong>{t.connection}</strong>
                </label>
                {#if !t.available}
                  <span class="meta">Not connected</span>
                  <button type="button" class="link" onclick={() => onConnect?.(t.connection)}
                    >Connect…</button
                  >
                  <button
                    type="button"
                    class="link"
                    disabled={busy}
                    onclick={() => void setHidden(widget, t.connection, !t.promptHidden)}
                    >{t.promptHidden
                      ? "Show the Connect prompt"
                      : "Hide the Connect prompt"}</button
                  >
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </li>
    {:else}
      {#if loaded && !error}
        <li class="empty">
          No widgets installed. A widget is a folder with a <code>widget.json</code> and a web page;
          the repository's <code>examples/widgets/</code> has one to copy.
        </li>
      {/if}
    {/each}
  </ul>
{/key}

<style>
  .hint,
  .meta,
  .empty {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .hint {
    margin: var(--space-0) var(--space-0) var(--space-3);
  }
  .notice {
    margin: var(--space-0) var(--space-0) var(--space-3);
    padding: var(--space-2) var(--space-3);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  .widgets {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .widgets > li {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    font-size: var(--font-size-sm);
  }
  .actions a {
    color: var(--color-accent);
  }
  .actions button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .actions button:disabled {
    color: var(--color-text-faint);
    cursor: default;
  }
  .tools {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
    font-size: var(--font-size-sm);
  }
  .tools li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  button.link {
    padding: var(--space-0) var(--space-1);
    font: inherit;
    color: var(--color-accent);
    background: transparent;
    border: none;
    cursor: pointer;
  }
  button.link:disabled {
    color: var(--color-text-faint);
    cursor: default;
  }
  .tools label {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
</style>
