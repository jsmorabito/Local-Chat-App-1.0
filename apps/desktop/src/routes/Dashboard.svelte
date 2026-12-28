<script lang="ts">
  // The Dashboard: a hub where your widgets sit on a grid. In Edit layout you drag a widget by its
  // grip to move it, and drag its corner to resize it (or use the arrow keys on either). The
  // layout is kept between launches (docs/decisions.md D18, lib/dashboardLayout.ts).
  import Icon from "../components/Icon.svelte";
  import Button from "../components/ui/Button.svelte";
  import EmptyState from "../components/ui/EmptyState.svelte";
  import WidgetHost from "../components/WidgetHost.svelte";
  import { href } from "../lib/router";
  import {
    addStarterWidgets,
    closeHome,
    getDashboardLayout,
    getSettings,
    listWidgets,
    setDashboardLayout,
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
    if (home && event.key === "Escape" && !event.defaultPrevented) void closeHome();
  }

  let widgets = $state<WidgetInfo[]>([]);
  let problems = $state<string[]>([]);
  let tiles = $state<Tile[]>([]);
  let loaded = $state(false);
  /** Turned off in Settings › General › Experimental. */
  let off = $state(false);
  let error = $state<string | null>(null);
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

  const byId = $derived(new Map(widgets.map((w) => [w.id, w])));
  /**
   * The tiles' elements stay in this order in the page, and CSS `order` puts them where the layout
   * says. Moving the elements themselves would drop the keyboard focus and end a drag in progress.
   */
  let domOrder = $state<string[]>([]);
  const tileById = $derived(new Map(tiles.map((t) => [t.id, t])));
  const place = $derived(new Map(tiles.map((t, i) => [t.id, i])));

  /** The layout worked out from what was saved and the widgets there are now. */
  function fit(saved: unknown, list: WidgetInfo[]): Tile[] {
    const preferred = Object.fromEntries(list.filter((w) => w.size).map((w) => [w.id, w.size!]));
    return normalize(
      saved,
      list.map((w) => w.id),
      preferred,
    );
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
      tiles = fit(saved, list.widgets);
      const here = new Set(tiles.map((t) => t.id));
      unseen = normalize(
        saved,
        Array.isArray(saved)
          ? saved
              .map((t) => (t as { id?: unknown })?.id)
              .filter((id): id is string => typeof id === "string")
          : [],
      ).filter((t) => !here.has(t.id));
      domOrder = tiles.map((t) => t.id);
      error = null;
    } catch (e) {
      error = `Couldn't load your widgets: ${String(e)}`;
    } finally {
      loaded = true;
    }
  }
  $effect(() => {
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
      tiles = fit(tiles, list.widgets);
      domOrder = [
        ...domOrder.filter((id) => byId.has(id)),
        ...tiles.map((t) => t.id).filter((id) => !domOrder.includes(id)),
      ];
    } catch (e) {
      error = `Couldn't load your widgets: ${String(e)}`;
    }
  }

  async function save() {
    try {
      const kept = await setDashboardLayout([...$state.snapshot(tiles), ...unseen]);
      // What came back includes the unseen ones; the grid shows only the widgets that are here.
      tiles = fit(kept, widgets);
      error = null;
    } catch (e) {
      error = `Couldn't save the layout: ${String(e)}`;
    }
  }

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
      {#if widgets.length > 0}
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

  <div class="grid" bind:this={grid} class:editing>
    {#each domOrder as id (id)}
      {@const tile = tileById.get(id)}
      {@const widget = byId.get(id)}
      {#if tile && widget}
        <div
          class="tile"
          class:editing
          class:dragging={drag?.id === tile.id}
          data-tile={tile.id}
          style:--cols={tile.cols}
          style:--rows={tile.rows}
          style:order={place.get(tile.id)}
        >
          <WidgetHost {widget} fill onChange={() => void refresh()} />
          {#if editing}
            <button
              type="button"
              class="grip"
              aria-label={`Move ${widget.name}`}
              onpointerdown={(e) => begin(e, tile.id, "move")}
              onpointermove={(e) => track(e, tile.id)}
              onpointerup={finish}
              onpointercancel={finish}
              onkeydown={(e) => key(e, tile.id, "move")}>⠿</button
            >
            <button
              type="button"
              class="corner"
              aria-label={`Resize ${widget.name}`}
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
  </div>

  {#if loaded && !off && widgets.length === 0 && !error}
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
  /* The Home window has no shell around it, so the page fills and scrolls the window itself. */
  .dashboard.home {
    box-sizing: border-box;
    height: 100vh;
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
