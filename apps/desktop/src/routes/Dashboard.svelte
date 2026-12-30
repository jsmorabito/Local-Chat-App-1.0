<script lang="ts">
  // The Dashboard: a hub where your widgets sit on pages. A page fills the window and never scrolls:
  // the grid's rows share the height there is, and widgets stretch over any space left. In Edit
  // layout you see their own sizes. There you drag a widget by its grip to move it, onto a page's
  // dot to send it to that page, and by its corner to resize it (or use the arrow keys on either).
  // You can also remove a widget there, and add it back from "Add widget". The layout is kept
  // between launches (docs/decisions.md D18 and D36, lib/dashboardLayout.ts).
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
    dropEmptyPages,
    fillLeft,
    GRID_COLS,
    grow,
    indexUnder,
    normalize,
    onPage,
    pack,
    PAGE_ROWS,
    pageCount,
    paginate,
    reorder,
    resizeOnPage,
    step,
    sizeAt,
    toPage,
    type Box,
    type Place,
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

  function keys(event: KeyboardEvent) {
    // A dialog on Home takes its keys for itself. This listens first, so it has to look.
    if (document.querySelector('[role="dialog"]')) return;
    if (event.defaultPrevented) return;
    if (home && event.key === "Escape") void closeHome();
    if (event.key !== "PageDown" && event.key !== "PageUp") return;
    // In a box with text in it, the keys move through the text.
    const at = event.target;
    if (at instanceof HTMLElement && at.isContentEditable) return;
    if ((at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement) && at.value) return;
    if (pages < 2 || !turnsPages(event.target)) return;
    event.preventDefault();
    show(page + (event.key === "PageDown" ? 1 : -1));
  }

  /** Whether Page Up and Page Down pressed here turn the page, and don't belong to something else. */
  function turnsPages(at: EventTarget | null): boolean {
    // Nothing has focus.
    if (!(at instanceof Element) || at === document.body || at === document.documentElement)
      return true;
    // The side panel beside the Dashboard scrolls with these keys.
    if (!main?.contains(at)) return false;
    // So does a long list in a widget.
    for (let el: Element | null = at; el && el !== main; el = el.parentElement) {
      const scrolls = ["auto", "scroll"].includes(getComputedStyle(el).overflowY);
      if (scrolls && el.scrollHeight > el.clientHeight) return false;
    }
    return true;
  }

  // ── Pages ────────────────────────────────────────────────────────────────────────────────
  let main = $state<HTMLElement>();
  let page = $state(0);
  /** While arranging, pages stay until you are done, even empty ones. This is how many there are. */
  let kept = $state(1);
  /** Why something you tried in Edit layout didn't happen. */
  let notice = $state<string | null>(null);

  function show(to: number) {
    page = Math.min(pages - 1, Math.max(0, to));
    notice = null;
  }

  const hint = $derived.by(() => {
    if (notice) return notice;
    if (onPage(tiles, page).length === 0)
      return "This page is empty. Add a widget, or drag one from another page onto this page's dot.";
    const stretch = "Widgets stretch over empty space when you press Done.";
    return pages > 1 ? `${stretch} Drag one onto a dot to move it to that page.` : stretch;
  });

  /** Changes the layout while arranging. */
  function arrange(next: Tile[]) {
    kept = Math.max(kept, pageCount(tiles), pageCount(next));
    tiles = next;
  }

  function toggleEditing() {
    editing = !editing;
    notice = null;
    if (editing) {
      kept = pageCount(tiles);
      return;
    }
    const before = $state.snapshot(tiles);
    // Pages before this one that turn out empty go away, so this one moves up.
    const used = new Set(before.map((t) => t.page));
    const emptyBefore = Array.from({ length: page }, (_, i) => i).filter((i) => !used.has(i));
    tiles = dropEmptyPages(before);
    show(page - emptyBefore.length);
    if (tiles.some((t, i) => t.page !== before[i]!.page)) void save();
  }

  /** How far a sideways swipe has to go to turn the page, and the pause that ends a swipe. */
  const SWIPE = 60;
  const SWIPE_PAUSE = 150;
  let swiped = 0;
  let turned = false;
  let swipeEnd: ReturnType<typeof setTimeout> | undefined;
  function swipe(event: WheelEvent) {
    if (pages < 2 || drag || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    // Something inside a widget that scrolls sideways keeps the swipe.
    for (let el = event.target as Element | null; el && el !== grid; el = el.parentElement)
      if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX))
        return;
    clearTimeout(swipeEnd);
    swipeEnd = setTimeout(() => {
      swiped = 0;
      turned = false;
    }, SWIPE_PAUSE);
    swiped += event.deltaX;
    // One page for each swipe, however long it coasts.
    if (turned || Math.abs(swiped) < SWIPE) return;
    turned = true;
    show(page + Math.sign(swiped));
  }
  $effect(() => () => clearTimeout(swipeEnd));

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
  /** The pointer is still on the page dot it last dropped a widget on. */
  let overDot = false;
  let pager = $state<HTMLElement>();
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
   * The tiles' elements stay in this order in the document, and their grid lines put them where the
   * layout says. Moving the elements themselves would drop the keyboard focus and end a drag in progress.
   */
  let domOrder = $state<string[]>([]);
  const tileById = $derived(new Map(tiles.map((t) => [t.id, t])));
  const pages = $derived(editing ? Math.max(kept, pageCount(tiles)) : pageCount(tiles));
  /** Where each tile goes on its page. Not stretched while arranging, so you see the room left. */
  const places = $derived.by(() => {
    const out = new Map<string, Place>();
    for (let p = 0; p < pages; p++) {
      const packed = pack(onPage(tiles, p)) ?? [];
      for (const place of editing ? packed : grow(packed)) out.set(place.id, place);
    }
    return out;
  });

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
    const shown = paginate(all.filter((t) => !t.hidden));
    // While arranging, an empty page stays, so you can still put something on it.
    tiles = editing ? shown : dropEmptyPages(shown);
    page = Math.min(page, pages - 1);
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
    const { page: _, ...rest } = tile;
    removed = [...removed, { ...rest, hidden: true }];
    arrange(paginate(tiles.filter((t) => t.id !== id)));
    notice = null;
    syncDomOrder();
    void save();
  }

  /**
   * Puts a widget on this page, or on another when this one has no room, installing it first if it is
   * one the app has.
   */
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
      const { hidden: _, page: __, ...tile } = found;
      const here = [...onPage(tiles, page), tile];
      lay([...all.filter((t) => t.id !== id), pack(here) ? { ...tile, page } : tile], widgets);
      kept = Math.max(kept, pageCount(tiles));
      show(tileById.get(id)?.page ?? page);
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
    return Array.from(grid.querySelectorAll<HTMLElement>("[data-tile]"))
      .filter((el) => tileById.get(el.dataset.tile!)?.page === page)
      .map((el) => {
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
    overDot = false;
    notice = null;
  }

  /** The page dot under the pointer (the New page button is the one after the last), or null. */
  function dotUnder(x: number, y: number): number | null {
    for (const el of pager?.querySelectorAll<HTMLElement>("[data-dot]") ?? []) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
        return Number(el.dataset.dot);
    }
    return null;
  }

  /** Moves a widget to a page and shows it there. False when that page has no room. */
  function sendTo(id: string, to: number): boolean {
    const next = toPage(tiles, id, to);
    if (!next) {
      notice = `Page ${to + 1} has no room for ${nameOf(id)}. Make a widget smaller first.`;
      return false;
    }
    arrange(next);
    show(to);
    return true;
  }

  /** Moves a widget past the first or last place on its page, to the next page with room that way. */
  function turnWith(id: string, by: number) {
    for (let to = page + by; to >= 0 && to < pages; to += by) {
      const next = toPage(tiles, id, to, by > 0 ? "first" : "last");
      if (!next) continue;
      arrange(next);
      show(to);
      return;
    }
    // At the very start or end there is nowhere to go, and nothing to explain.
    const more = tiles[tiles.findIndex((t) => t.id === id) + by]?.page === page;
    if (page + by < 0 || page + by >= pages) {
      if (more) notice = `${nameOf(id)} doesn't fit further that way. Make a widget smaller first.`;
    } else notice = `No page that way has room for ${nameOf(id)}. Make a widget smaller first.`;
  }

  function newPage() {
    kept = pages + 1;
    show(kept - 1);
  }

  function track(event: PointerEvent, id: string) {
    if (!grid || drag?.id !== id) return;
    if (drag.mode === "move") {
      const dot = dotUnder(event.clientX, event.clientY);
      if (dot !== null) {
        // The dots shift when a page is added, so the pointer has to leave them before the next.
        if (!overDot && sendTo(id, dot)) {
          before = $state.snapshot(tiles);
          filling = false;
        }
        overDot = true;
        return;
      }
      overDot = false;
      if (event.clientX <= grid.getBoundingClientRect().left + EDGE) {
        if (!filling) arrange(fillLeft(before, id));
        filling = true;
        return;
      }
      if (filling) tiles = before;
      filling = false;
      const to = indexUnder(tiles, boxes(), id, event.clientX, event.clientY);
      if (to !== null) tiles = reorder(tiles, id, to);
      return;
    }
    const el = grid.querySelector<HTMLElement>(`[data-tile="${CSS.escape(id)}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(grid);
    const gap = parseFloat(style.columnGap) || 0;
    const height = (grid.clientHeight - gap * (PAGE_ROWS - 1)) / PAGE_ROWS;
    const width = (grid.clientWidth - gap * (GRID_COLS - 1)) / GRID_COLS;
    const size = sizeAt(
      { left: r.left, top: r.top },
      { width, height },
      gap,
      event.clientX,
      event.clientY,
    );
    tiles = resizeOnPage(tiles, id, size.cols, size.rows);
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
      arrange(fillLeft(tiles, id));
    } else if (mode === "move") {
      const by = dx || dy;
      notice = null;
      const next = step(tiles, id, by);
      if (next) tiles = next;
      else turnWith(id, by);
    } else {
      tiles = resizeOnPage(tiles, id, tile.cols + dx, tile.rows + dy);
    }
    void save();
  }
</script>

<svelte:window onkeydown={keys} />

<main class="dashboard" class:home bind:this={main} onwheel={swipe}>
  <header>
    <h1 class="text-large-title">{home ? today : "Dashboard"}</h1>
    <div class="actions">
      {#if editing}
        <span class="add-widget">
          <Menu label="Add widget" items={addable}>
            {#snippet trigger()}<Icon name="plus" /> Add widget{/snippet}
          </Menu>
        </span>
      {/if}
      {#if loaded && !off}
        <button type="button" class:active={editing} aria-pressed={editing} onclick={toggleEditing}
          >{editing ? "Done" : "Edit layout"}</button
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
  <div class="grid" class:empty={tiles.length === 0} bind:this={grid}>
    {#key calendarChoice}
      {#each domOrder as id (id)}
        {@const tile = tileById.get(id)}
        {@const widget = byId.get(id)}
        {@const name = nameOf(id)}
        {@const at = places.get(id)}
        {#if tile && name && at}
          <!-- Widgets on other pages stay loaded, so turning a page shows them at once. -->
          <div
            class="tile"
            class:editing
            class:dragging={drag?.id === tile.id}
            class:off={tile.page !== page}
            inert={tile.page !== page}
            data-tile={tile.id}
            data-page={tile.page}
            style:--col={at.col + 1}
            style:--row={at.row + 1}
            style:--cols={at.cols}
            style:--rows={at.rows}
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

  {#if tiles.length > 0 && (pages > 1 || editing)}
    <div class="pager" bind:this={pager}>
      {#if editing}
        <p class="hint" role="status">
          {hint}
        </p>
      {/if}
      <nav aria-label="Pages">
        {#each { length: pages }, i (i)}
          <button
            type="button"
            class="dot"
            data-dot={i}
            aria-label={`Page ${i + 1}`}
            aria-current={i === page ? "page" : undefined}
            onclick={() => show(i)}><span></span></button
          >
        {/each}
        {#if editing}
          <button
            type="button"
            class="dot"
            data-dot={pages}
            aria-label="New page"
            title="New page"
            disabled={onPage(tiles, pages - 1).length === 0}
            onclick={newPage}><Icon name="plus" /></button
          >
        {/if}
      </nav>
    </div>
  {/if}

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
  /* One page: twelve columns and eight rows (PAGE_ROWS) that share the space there is, so every
     widget on it is in view. The pages lie on top of each other, and one is shown. */
  .grid {
    display: grid;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    flex: 1;
    grid-template-rows: repeat(8, minmax(0, 1fr));
    gap: var(--space-3);
    min-height: var(--space-0);
  }
  .tile {
    position: relative;
    grid-column: var(--col) / span var(--cols);
    grid-row: var(--row) / span var(--rows);
    min-width: var(--space-0);
    min-height: var(--space-0);
  }
  .tile.off {
    visibility: hidden;
  }
  .grid.empty {
    display: none;
  }
  .pager {
    display: flex;
    flex: none;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
  }
  .pager nav {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
  }
  .dot {
    display: grid;
    place-items: center;
    width: var(--size-control-sm);
    height: var(--size-control-sm);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .dot span {
    width: var(--size-status-dot);
    height: var(--size-status-dot);
    background: var(--color-border-strong);
    border-radius: var(--radius-full);
  }
  .dot:hover span {
    background: var(--color-text-muted);
  }
  .dot[aria-current] span {
    background: var(--color-accent);
  }
  .dot:disabled {
    opacity: var(--opacity-disabled);
    cursor: default;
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
