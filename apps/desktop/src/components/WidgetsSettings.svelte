<script lang="ts">
  // Settings › Widgets: the widgets installed in the app's config folder, and which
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
  import EmptyState from "./ui/EmptyState.svelte";
  import LinkRow from "./LinkRow.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";

  interface Props {
    /** Asked to take you to connecting this connector (its page in Integrations). */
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
  {#each widgets as widget (widget.id)}
    <SettingsCard
      title={widget.name}
      description={widget.tools.length === 0
        ? "It doesn't use any connector tools."
        : widget.version
          ? `Version ${widget.version}. It can run only the tools you allow.`
          : "It can run only the tools you allow."}
    >
      {#each widget.tools as t (t.connection + "/" + t.tool)}
        <SettingRow
          title={`${t.tool} on ${t.connection}`}
          description={t.available ? undefined : "Not connected"}
          id={`tool-${widget.id}-${t.connection}-${t.tool}`}
        >
          {#if !t.available}
            <button type="button" class="secondary" onclick={() => onConnect?.(t.connection)}
              >Connect…</button
            >
            <button
              type="button"
              class="secondary small"
              disabled={busy}
              onclick={() => void setHidden(widget, t.connection, !t.promptHidden)}
              >{t.promptHidden ? "Show the Connect prompt" : "Hide the Connect prompt"}</button
            >
          {/if}
          <input
            id={`tool-${widget.id}-${t.connection}-${t.tool}`}
            type="checkbox"
            class="switch"
            checked={t.granted}
            disabled={busy}
            aria-label={`${t.tool} on ${t.connection}`}
            onchange={(e) => toggle(widget, t, e.currentTarget.checked)}
          />
        </SettingRow>
      {/each}
      <LinkRow href={href({ name: "dashboard" })} title="Open Dashboard" />
      <SettingRow title="Remove all access" description="Stops it running any connector tool.">
        <button
          type="button"
          class="secondary"
          disabled={busy || !widget.tools.some((t) => t.granted)}
          onclick={() => void allow(widget, [])}>Remove all access</button
        >
      </SettingRow>
    </SettingsCard>
  {:else}
    {#if loaded && !error}
      <SettingsCard>
        <EmptyState title="No widgets installed">
          A widget is a folder with a <code>widget.json</code> and a web page; the repository's
          <code>examples/widgets/</code> has one to copy.
        </EmptyState>
      </SettingsCard>
    {/if}
  {/each}
{/key}

<style>
  .hint {
    margin: var(--space-0) var(--space-0) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .notice {
    margin: var(--space-0) var(--space-0) var(--space-3);
    padding: var(--space-2) var(--space-3);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button.secondary {
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
  }
  button:disabled {
    cursor: default;
    opacity: var(--opacity-disabled);
  }
</style>
