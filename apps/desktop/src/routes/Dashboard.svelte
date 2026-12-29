<script lang="ts">
  // The Dashboard: a hub where your widgets sit on a grid. In Edit layout you drag a widget by its
  // grip to move it, and drag its corner to resize it (or use the arrow keys on either). You can
  // also remove a widget there, and add it back from "Add widget". The
  // layout is kept between launches (docs/decisions.md D18, lib/dashboardLayout.ts).
  import Icon from "../components/Icon.svelte";
  import Button from "../components/ui/Button.svelte";
  import EmptyState from "../components/ui/EmptyState.svelte";
  import Menu from "../components/ui/Menu.svelte";
  import type { MenuEntry } from "../components/ui/MenuList.svelte";
  import WidgetHost from "../components/WidgetHost.svelte";
  import AskBox from "../components/AskBox.svelte";
  import TasksTile from "../components/TasksTile.svelte";
  import TodayStrip from "../components/TodayStrip.svelte";
  import PinnedTile from "../components/PinnedTile.svelte";
  import ProjectTile from "../components/ProjectTile.svelte";
  import MailTile from "../components/MailTile.svelte";
  import NeedsYouTile from "../components/NeedsYouTile.svelte";
  import { forgetOld } from "../lib/homeCache";
  import { href } from "../lib/router";
  import {
    addStarterWidgets,
    closeHome,
    getDashboardLayout,
    getSettings,
    listWidgets,
    setDashboardLayout,
    STARTER_WIDGETS,
    type WidgetInfo,
  } from "../lib/backend";
  import {
    fillLeft,
    GRID_COLS,
    indexUnder,
    MAX_ROWS,
    move,
    normalize,
    resize,
    sizeAt,
    type Box,
    type Tile,
  } from "../lib/dashboardLayout";

  interface Props {
    /** The full-screen Home window: it has its own switch, shows the date and can be closed. */
    home?: boolean;
  }
  let { home = false }: Props = $props();

  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  function escape(event: KeyboardEvent) {
    // A dialog on Home takes Escape for itself. This listens first, so it has to look.
    if (document.querySelector('[role="dialog"]')) return;
    if (home && event.key === "Escape" && !event.defaultPrevented) void closeHome();
  }

  let widgets = $state<WidgetInfo[]>([]);
  let problems = $state<string[]>([]);
  let tiles = $state<Tile[]>([]);
  let loaded = $state(false);
  /** Turned off in Settings › General › Experimental. */
  let off = $state(false);
  let error = $state<string | null>(null);
  let calendarChoice = $state(0);
  let editing = $state(false);
  /** The tile being dragged or resized by the pointer, and which. */
  let drag = $state<{ id: string; mode: "move" | "resize" } | null>(null);
  let grid = $state<HTMLElement>();
  /** How close to the grid's left edge a dragged widget has to be to fill the left half. */
  const EDGE = 48;
  /** The layout as it was when a drag began, to go back to if it leaves the left edge. */
  let before: Tile[] = [];
  let filling = false;
  /**
   * Saved places for widgets that aren't there right now (a widget.json with a typo, a folder
   * moved for a moment). They are saved back with the rest, so fixing the widget finds its tile
   * where it was.
   */
  let unseen: Tile[] = [];
  /** Widgets that are part of the app. They are on the grid only once you add them. */
  const BUILT_IN = [
    { id: "builtin-needs", name: "Needs you", size: { cols: 4, rows: 6 } },
    { id: "builtin-tasks", name: "Tasks", size: { cols: 4, rows: 6 } },
    { id: "builtin-pinned", name: "Pinned", size: { cols: 8, rows: 4 } },
    { id: "builtin-project", name: "Project", size: { cols: 4, rows: 6 } },
    { id: "builtin-mail", name: "Mail", size: { cols: 6, rows: 6 } },
  ];
  /** Widgets you removed from the grid, with the size each had. */
  let removed = $state<Tile[]>([]);

  const byId = $derived(new Map(widgets.map((w) => [w.id, w])));
  const nameOf = (id: string) => byId.get(id)?.name ?? BUILT_IN.find((b) => b.id === id)?.name;
  /**
   * The tiles' elements stay in this order in the page, and CSS `order` puts them where the layout
   * says. Moving the elements themselves would drop the keyboard focus and end a drag in progress.
   */
  let domOrder = $state<string[]>([]);
  const tileById = $derived(new Map(tiles.map((t) => [t.id, t])));
  const place = $derived(new Map(tiles.map((t, i) => [t.id, i])));

  /** The layout worked out from what was saved and the widgets there are now. */
  function fit(saved: unknown, list: Pick<WidgetInfo, "id" | "size">[]): Tile[] {
    const preferred = Object.fromEntries(list.filter((w) => w.size).map((w) => [w.id, w.size!]));
    return normalize(
      saved,
      list.map((w) => w.id),
      preferred,
    );
  }

  /** Splits a saved layout into what is on the grid, what you removed and what isn't there. */
  function lay(saved: unknown, list: WidgetInfo[]) {
    const savedIds = Array.isArray(saved)
      ? saved
          .map((t) => (t as { id?: unknown })?.id)
          .filter((id): id is string => typeof id === "string")
      : [];
    const all = fit(saved, [...list, ...BUILT_IN.filter((b) => savedIds.includes(b.id))]);
    tiles = all.filter((t) => !t.hidden);
    removed = all.filter((t) => t.hidden);
    const here = new Set(all.map((t) => t.id));
    unseen = normalize(saved, savedIds).filter((t) => !here.has(t.id));
  }

  /** Every place there is to keep, as it is saved. */
  const layout = () => [...$state.snapshot(tiles), ...$state.snapshot(removed), ...unseen];

  /** Keeps the page's order of elements in step with which tiles are on the grid. */
  function syncDomOrder() {
    const on = new Set(tiles.map((t) => t.id));
    domOrder = [
      ...domOrder.filter((id) => on.has(id)),
      ...tiles.map((t) => t.id).filter((id) => !domOrder.includes(id)),
    ];
  }

  async function load() {
    try {
      off =
        !home && (await getSettings().catch(() => null))?.settings.experimental?.dashboard !== true;
      if (off) return;
      const [list, saved] = await Promise.all([
        listWidgets(),
        getDashboardLayout().catch(() => []),
      ]);
      widgets = list.widgets;
      problems = list.problems;
      lay(saved, list.widgets);
      domOrder = tiles.map((t) => t.id);
      error = null;
    } catch (e) {
      error = `Couldn't load your widgets: ${String(e)}`;
    } finally {
      loaded = true;
    }
  }
  $effect(() => {
    forgetOld();
    void load();
  });

  let adding = $state(false);
  async function addStarters() {
    adding = true;
    try {
      await addStarterWidgets();
      await load();
    } catch (e) {
      error = `Couldn't add the widgets: ${String(e)}`;
    } finally {
      adding = false;
    }
  }

  /** After a widget's access changed: its tools show again, the layout stays as it is. */
  async function refresh() {
    try {
      const list = await listWidgets();
      widgets = list.widgets;
      problems = list.problems;
      lay(layout(), list.widgets);
      syncDomOrder();
    } catch (e) {
      error = `Couldn't load your widgets: ${String(e)}`;
    }
  }

  async function save() {
    try {
      const kept = await setDashboardLayout(layout());
      // What came back includes removed and unseen ones; the grid shows only the rest.
      lay(kept, widgets);
      error = null;
    } catch (e) {
      error = `Couldn't save the layout: ${String(e)}`;
    }
  }

  // ── Removing and adding ──────────────────────────────────────────────────────────────────
  /** Takes a widget off the grid. Its files and permissions stay. */
  function remove(id: string) {
    const tile = tiles.find((t) => t.id === id);
    if (!tile) return;
    removed = [...removed, { ...tile, hidden: true }];
    tiles = tiles.filter((t) => t.id !== id);
    syncDomOrder();
    void save();
  }

  /** Puts a widget at the end of the grid, installing it first if it is one the app has. */
  async function add(id: string) {
    adding = true;
    try {
      const builtIn = BUILT_IN.find((b) => b.id === id);
      if (!builtIn && !byId.has(id)) {
        await addStarterWidgets(id);
        await refresh();
      }
      const all = layout();
      const found = all.find((t) => t.id === id) ?? (builtIn && { id, ...builtIn.size });
      if (!found) return;
      const { hidden: _, ...tile } = found;
      lay([...all.filter((t) => t.id !== id), tile], widgets);
      syncDomOrder();
      await save();
    } catch (e) {
      error = `Couldn't add the widget: ${String(e)}`;
    } finally {
      adding = false;
    }
  }

  const addable = $derived.by<MenuEntry[]>(() => {
    const choices = [
      ...removed.map((t) => ({ id: t.id, name: nameOf(t.id) ?? t.id })),
      ...BUILT_IN.filter((b) => ![...tiles, ...removed].some((t) => t.id === b.id)),
      // A broken one is named in a problem line, and adding wouldn't replace its folder.
      ...STARTER_WIDGETS.filter(
        (s) => !byId.has(s.id) && !problems.some((p) => p.startsWith(`${s.id}:`)),
      ),
    ];
    if (choices.length === 0)
      return [{ label: "All your widgets are here", disabled: true, onselect: () => {} }];
    return choices.map((c) => ({
      label: c.name,
      disabled: adding,
      onselect: () => void add(c.id),
    }));
  });

  // ── Moving and resizing with the pointer ─────────────────────────────────────────────────
  function boxes(): Box[] {
    if (!grid) return [];
    return Array.from(grid.querySelectorAll<HTMLElement>("[data-tile]")).map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.dataset.tile!, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
  }

  function begin(event: PointerEvent, id: string, mode: "move" | "resize") {
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = { id, mode };
    before = $state.snapshot(tiles);
    filling = false;
  }

  /** How many rows reach the bottom of the window from the top of the grid. */
  function rowsToBottom(): number {
    const page = grid?.parentElement;
    if (!grid || !page) return MAX_ROWS;
    const style = getComputedStyle(grid);
    const gap = parseFloat(style.rowGap) || 0;
    const height = parseFloat(style.gridAutoRows) || 80;
    const above = grid.getBoundingClientRect().top - page.getBoundingClientRect().top;
    const below = parseFloat(getComputedStyle(page).paddingBottom) || 0;
    const room = page.clientHeight - above - page.scrollTop - below;
    return Math.floor((room + gap) / (height + gap));
  }

  function track(event: PointerEvent, id: string) {
    if (!grid || drag?.id !== id) return;
    if (drag.mode === "move") {
      if (event.clientX <= grid.getBoundingClientRect().left + EDGE) {
        if (!filling) tiles = fillLeft(before, id, rowsToBottom());
        filling = true;
        return;
      }
      if (filling) tiles = before;
      filling = false;
      const to = indexUnder(tiles, boxes(), id, event.clientX, event.clientY);
      if (to !== null) tiles = move(tiles, id, to);
      return;
    }
    const el = grid.querySelector<HTMLElement>(`[data-tile="${CSS.escape(id)}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(grid);
    const gap = parseFloat(style.columnGap) || 0;
    const height = parseFloat(style.gridAutoRows) || 80;
    const width = (grid.clientWidth - gap * (GRID_COLS - 1)) / GRID_COLS;
    const size = sizeAt(
      { left: r.left, top: r.top },
      { width, height },
      gap,
      event.clientX,
      event.clientY,
    );
    tiles = resize(tiles, id, size.cols, size.rows);
  }

  function finish() {
    if (!drag) return;
    drag = null;
    void save();
  }

  // ── The same with the keyboard ───────────────────────────────────────────────────────────
  function key(event: KeyboardEvent, id: string, mode: "move" | "resize") {
    const dx = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const dy = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (dx === 0 && dy === 0) return;
    event.preventDefault();
    const tile = tiles.find((t) => t.id === id);
    if (!tile) return;
    if (mode === "move" && event.shiftKey && event.key === "ArrowLeft") {
      tiles = fillLeft(tiles, id, rowsToBottom());
    } else if (mode === "move") {
      tiles = move(tiles, id, tiles.indexOf(tile) + (dx || dy));
    } else {
      tiles = resize(tiles, id, tile.cols + dx, tile.rows + dy);
    }
    void save();
  }
</script>

<svelte:window onkeydown={escape} />

<main class="dashboard" class:home>
  <header>
    <h1>{home ? today : "Dashboard"}</h1>
    <div class="actions">
      {#if editing}
        <span class="add-widget">
          <Menu label="Add widget" items={addable}>
            {#snippet trigger()}<Icon name="plus" /> Add widget{/snippet}
          </Menu>
        </span>
      {/if}
      {#if loaded && !off}
        <button
          type="button"
          class:active={editing}
          aria-pressed={editing}
          onclick={() => (editing = !editing)}>{editing ? "Done" : "Edit layout"}</button
        >
      {/if}
      {#if home}
        <button type="button" aria-label="Close Home" onclick={() => void closeHome()}>
          <Icon name="x" />
        </button>
      {/if}
    </div>
  </header>

  {#if home}
    <AskBox />
    <TodayStrip onCalendarsChanged={() => calendarChoice++} />
  {/if}

  {#if off}
    <p class="hint">
      The Dashboard is turned off. Turn it on in <a
        href={href({ name: "settings", section: "general" })}>Settings › General › Experimental</a
      >.
    </p>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#each problems as problem (problem)}
    <p class="problem" role="status">{problem}</p>
  {/each}

  <!-- Changing which calendars are shown reads every widget again. -->
  <div class="grid" bind:this={grid} class:editing>
    {#key calendarChoice}
      {#each domOrder as id (id)}
        {@const tile = tileById.get(id)}
        {@const widget = byId.get(id)}
        {@const name = nameOf(id)}
        {#if tile && name}
          <div
            class="tile"
            class:editing
            class:dragging={drag?.id === tile.id}
            data-tile={tile.id}
            style:--cols={tile.cols}
            style:--rows={tile.rows}
            style:order={place.get(tile.id)}
          >
            {#if widget}
              <WidgetHost {widget} fill onChange={() => void refresh()} />
            {:else}
              <!-- Nothing inside can be used while you arrange the grid. -->
              <div class="built-in" inert={editing}>
                {#if id === "builtin-pinned"}<PinnedTile />
                {:else if id === "builtin-project"}<ProjectTile />
                {:else if id === "builtin-mail"}<MailTile />
                {:else if id === "builtin-needs"}<NeedsYouTile />
                {:else}<TasksTile />{/if}
              </div>
            {/if}
            {#if editing}
              <button
                type="button"
                class="remove"
                aria-label={`Remove ${name}`}
                onclick={() => remove(tile.id)}><Icon name="x" /></button
              >
              <button
                type="button"
                class="grip"
                aria-label={`Move ${name}`}
                onpointerdown={(e) => begin(e, tile.id, "move")}
                onpointermove={(e) => track(e, tile.id)}
                onpointerup={finish}
                onpointercancel={finish}
                onkeydown={(e) => key(e, tile.id, "move")}>⠿</button
              >
              <button
                type="button"
                class="corner"
                aria-label={`Resize ${name}`}
                onpointerdown={(e) => begin(e, tile.id, "resize")}
                onpointermove={(e) => track(e, tile.id)}
                onpointerup={finish}
                onpointercancel={finish}
                onkeydown={(e) => key(e, tile.id, "resize")}>◢</button
              >
            {/if}
          </div>
        {/if}
      {/each}
    {/key}
  </div>

  {#if loaded && !off && removed.length > 0 && tiles.length === 0}
    <p class="hint">You removed every widget. Press Edit layout, then Add widget.</p>
  {/if}

  {#if loaded && !off && widgets.length === 0 && tiles.length === 0 && removed.length === 0 && !error}
    <div class="no-widgets">
      <EmptyState title="Add your first widgets">
        Start with a month calendar and a list of your active projects. Each one shows what it wants
        to read from your connectors, and waits for you to allow it.
        {#snippet action()}
          <Button variant="primary" loading={adding} onclick={() => void addStarters()}
            >Add starter widgets</Button
          >
        {/snippet}
      </EmptyState>
    </div>
  {/if}
</main>

<style>
  .dashboard {
    display: flex;
    flex-direction: column;
    flex: 1;
    gap: var(--space-4);
    min-width: var(--space-0);
    padding: var(--space-8);
    overflow-y: auto;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .actions {
    display: flex;
    gap: var(--space-2);
  }
  .add-widget :global(.trigger) {
    gap: var(--space-1);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border-strong);
  }
  /* The Home window has no shell around it, so the page fills and scrolls the window itself. */
  .dashboard.home {
    box-sizing: border-box;
    height: 100vh;
  }
  /* Widgets can arrive a moment after the window has faded in, so they fade in too. */
  .dashboard.home .tile {
    animation: arrive var(--duration-normal) ease-out;
  }
  @keyframes arrive {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dashboard.home .tile {
      animation: none;
    }
  }
  h1 {
    margin: var(--space-0);
    font-size: var(--font-size-xl);
  }
  header button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  header button.active {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
  .hint,
  .problem {
    margin: var(--space-0);
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  /* In the middle of what is left of the page, so an empty Home doesn't look broken. */
  .no-widgets {
    display: grid;
    flex: 1;
    place-content: center;
  }
  .no-widgets :global(.empty) {
    align-items: center;
    max-width: var(--size-empty-text);
    text-align: center;
  }
  .error {
    margin: var(--space-0);
    color: var(--color-danger);
    font-size: var(--font-size-sm);
  }
  /* Twelve columns of equal width; a widget is some number of them wide and of rows tall, and the
     grid packs the rest around it. */
  .grid {
    display: grid;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    grid-auto-rows: var(--size-dashboard-row);
    grid-auto-flow: dense;
    gap: var(--space-3);
  }
  .tile {
    position: relative;
    grid-column: span var(--cols);
    grid-row: span var(--rows);
    min-width: var(--space-0);
    min-height: var(--space-0);
  }
  /* On a narrow window every widget takes the full width. */
  @media (max-width: 720px) {
    .tile {
      grid-column: 1 / -1;
    }
  }
  .built-in {
    height: 100%;
  }
  /* The remove button sits where the tile's own + is, and that can't be used now anyway. */
  .built-in[inert] :global(.new) {
    visibility: hidden;
  }
  /* A frame swallows the pointer, so while arranging it lets everything through to the grip. */
  .tile.editing :global(iframe) {
    pointer-events: none;
  }
  .tile.editing {
    outline: var(--border-width) dashed var(--color-border-strong);
    outline-offset: calc(var(--space-1) * -1);
    border-radius: var(--radius-lg);
  }
  .tile.dragging {
    opacity: var(--opacity-soft);
    z-index: var(--z-raised);
  }
  .remove,
  .grip,
  .corner {
    position: absolute;
    display: grid;
    place-items: center;
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border-strong);
    box-shadow: var(--shadow-sm);
    cursor: grab;
    touch-action: none;
  }
  .remove {
    top: var(--space-2);
    right: var(--space-2);
    width: var(--space-6);
    height: var(--space-6);
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .remove:hover,
  .remove:focus-visible {
    color: var(--color-danger);
    border-color: var(--color-danger);
  }
  .grip {
    top: var(--space-2);
    right: var(--space-0);
    left: var(--space-0);
    width: var(--space-10);
    height: var(--space-6);
    margin-inline: auto;
    border-radius: var(--radius-full);
  }
  .corner {
    right: var(--space-2);
    bottom: var(--space-2);
    width: var(--space-6);
    height: var(--space-6);
    border-radius: var(--radius-md);
    cursor: nwse-resize;
  }
  .grip:hover,
  .corner:hover,
  .grip:focus-visible,
  .corner:focus-visible {
    color: var(--color-accent);
    border-color: var(--color-accent);
  }
</style>
