<script lang="ts">
  // The Pinned widget on Home and the Dashboard: cards for the chats, projects, artifacts, tasks
  // and links you chose to keep in reach.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import PinPicker from "./PinPicker.svelte";
  import MenuList, { type MenuEntry, type MenuItem } from "./ui/MenuList.svelte";
  import { openLink } from "../lib/backend";
  import { checklistKey } from "../lib/checklist";
  import { keepShown, lastShown } from "../lib/homeCache";
  import { PIN_ICONS } from "../lib/pinIcons";
  import { loadPins, moved, pinKey, toggled, updatePins, type Pin } from "../lib/pins";
  import { artifactPins, chatPins, projectPins } from "../lib/pinSources";
  import { href } from "../lib/router";

  let pins = $state<Pin[]>([]);
  /** The pinned chats, projects and artifacts as they are now, to show their current names. */
  let current = $state<Pin[]>([]);
  let loaded = $state(false);
  let picking = $state(false);
  let error = $state<string | null>(null);
  /** The card whose menu is open, and where it is drawn. */
  let menu = $state<{ key: string; x: number; y: number; card: HTMLElement } | null>(null);
  /** The card being renamed. */
  let renaming = $state<{ key: string; name: string; own: string } | null>(null);

  const last = lastShown<{ pins: Pin[]; current: Pin[] }>("pinned");
  function restore(kept: NonNullable<typeof last>) {
    ({ pins, current } = kept);
    loaded = true;
  }
  if (last) restore(last);

  async function load() {
    try {
      pins = await loadPins();
      error = null;
    } catch (e) {
      error = `Couldn't load your pins: ${String(e)}`;
      return;
    } finally {
      loaded = true;
    }
    const has = (kind: Pin["kind"]) => pins.some((p) => p.kind === kind);
    // Only what is pinned is read. One that fails keeps the saved names.
    const found = await Promise.all(
      [
        ...(has("chat") ? [chatPins(true)] : []),
        ...(has("project") ? [projectPins()] : []),
        ...(has("artifact") ? [artifactPins()] : []),
      ].map((read) => read.catch(() => [])),
    );
    current = found.flat();
    // Only what is pinned, not every chat and artifact there is to match against.
    const matched = current.filter((c) =>
      pins.some((p) => p.kind === c.kind && (p.ref === c.ref || (!!p.id && p.id === c.id))),
    );
    keepShown("pinned", { pins, current: matched });
  }

  onMount(() => {
    void load();
    // Home stays loaded between openings, and pins can change in the other window.
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  });

  /** A pin with what is true of it now. A renamed or moved chat is found by its id. */
  function now(pin: Pin): Pin {
    const found =
      current.find((c) => c.kind === pin.kind && c.ref === pin.ref) ??
      (pin.id ? current.find((c) => c.kind === pin.kind && c.id === pin.id) : undefined);
    return found ? { ...pin, ...found } : pin;
  }

  /** The page of the app a pin opens, if it is one. */
  function page(pin: Pin): string | null {
    if (pin.kind === "chat") return href({ name: "chat", chatId: pin.ref });
    if (pin.kind === "project") return href({ name: "projects", project: pin.ref });
    if (pin.kind === "artifact") return href({ name: "artifacts", artifact: pin.ref });
    return null;
  }

  async function open(pin: Pin) {
    error = null;
    try {
      if (pin.kind === "link") await openLink(pin.ref);
      else if (pin.url) await openLink(pin.url);
      // A checklist item opens the checklist.
      else location.hash = href({ name: "chat", chatId: await checklistKey() });
    } catch (e) {
      error = `Couldn't open ${pin.title}: ${String(e)}`;
    }
  }

  /** Room the menu needs, so one opened near an edge stays in the window. */
  const MENU = { width: 208, height: 260 };

  function openMenu(event: MouseEvent | KeyboardEvent, key: string) {
    event.preventDefault();
    const card = event.currentTarget as HTMLElement;
    const box = card.getBoundingClientRect();
    // From the keyboard there is no pointer, so it opens over the card.
    const pointer = event instanceof MouseEvent && (event.clientX > 0 || event.clientY > 0);
    const x = pointer ? event.clientX : box.left;
    const y = pointer ? event.clientY : box.bottom;
    menu = {
      key,
      x: Math.max(0, Math.min(x, window.innerWidth - MENU.width)),
      y: Math.max(0, Math.min(y, window.innerHeight - MENU.height)),
      card,
    };
  }

  /** Not every webview opens a menu for Shift+F10 by itself. */
  function menuKey(event: KeyboardEvent, key: string) {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      openMenu(event, key);
    }
  }

  const ICONS = {
    open: "arrow-up-right",
    copy: "copy",
    rename: "pencil",
    earlier: "arrow-up",
    later: "arrow-down",
    unpin: "x",
  } as const;

  function entries(key: string): MenuEntry[] {
    const at = pins.findIndex((p) => pinKey(p) === key);
    const saved = pins[at];
    if (!saved) return [];
    const pin = now(saved);
    const address = pin.kind === "link" ? pin.ref : pin.url;
    const entry = (
      id: keyof typeof ICONS,
      label: string,
      onselect: () => void,
      disabled = false,
    ): MenuItem => ({ id, label, onselect, disabled, icon });
    return [
      entry("open", "Open", () => {
        const to = page(pin);
        if (to) location.hash = to;
        else void open(pin);
      }),
      ...(address ? [entry("copy", "Copy link", () => void copy(address))] : []),
      { type: "separator" },
      entry("rename", "Rename…", () => {
        renaming = { key, name: pin.label ?? pin.title, own: pin.title };
      }),
      entry("earlier", "Move earlier", () => move(key, -1), at === 0),
      entry("later", "Move later", () => move(key, 1), at === pins.length - 1),
      { type: "separator" },
      entry("unpin", "Unpin", () => void change((list) => list.filter((p) => pinKey(p) !== key))),
    ];
  }

  const move = (key: string, by: number) => void change((list) => moved(list, key, by));

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      error = null;
    } catch (e) {
      error = `Couldn't copy the link: ${String(e)}`;
    }
  }

  /** An empty name, or the thing's own, goes back to following the thing's name. */
  function rename(event: Event) {
    event.preventDefault();
    if (!renaming) return;
    const { key, own } = renaming;
    const name = renaming.name.trim();
    renaming = null;
    void change((list) =>
      list.map((p) => {
        if (pinKey(p) !== key) return p;
        const { label: _, ...rest } = p;
        return name && name !== own ? { ...rest, label: name } : rest;
      }),
    );
  }

  function closeMenu(refocus: boolean) {
    if (refocus) menu?.card.focus();
    menu = null;
  }

  /** Escape in the rename box is for the box: without this it also closes Home. */
  function keepEscape(e: KeyboardEvent) {
    if (e.key === "Escape") e.preventDefault();
  }

  const selectAll = (node: HTMLInputElement) => {
    node.focus();
    node.select();
  };

  async function change(edit: (list: Pin[]) => Pin[]) {
    try {
      pins = await updatePins(edit);
      error = null;
    } catch (e) {
      error = `Couldn't save your pins: ${String(e)}`;
    }
  }
</script>

{#snippet card(pin: Pin)}
  <Icon name={PIN_ICONS[pin.kind]} />
  <span class="title">{pin.label ?? pin.title}</span>
  {#if pin.detail}<span class="detail">{pin.detail}</span>{/if}
{/snippet}

<section class="pinned-tile" aria-label="Pinned">
  <div class="bar">
    <span class="name">Pinned</span>
    <button
      type="button"
      class="icon-button"
      aria-label="Pin something"
      onclick={() => (picking = true)}
    >
      <Icon name="plus" />
    </button>
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if loaded && pins.length === 0}
    <div class="empty">
      <Icon name="pin" />
      <p>Keep the chats, projects, artifacts, tasks and links you use most here.</p>
      <button type="button" class="choose" onclick={() => (picking = true)}
        >Choose what to pin</button
      >
    </div>
  {:else}
    <ul>
      {#each pins as saved (pinKey(saved))}
        {@const pin = now(saved)}
        {@const to = page(pin)}
        <li>
          {#if to}
            <a
              class="card"
              href={to}
              oncontextmenu={(e) => openMenu(e, pinKey(saved))}
              onkeydown={(e) => menuKey(e, pinKey(saved))}
            >
              {@render card(pin)}
            </a>
          {:else}
            <button
              type="button"
              class="card"
              onclick={() => void open(pin)}
              oncontextmenu={(e) => openMenu(e, pinKey(saved))}
              onkeydown={(e) => menuKey(e, pinKey(saved))}
            >
              {@render card(pin)}
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#snippet icon(item: MenuItem)}
  <Icon name={ICONS[item.id as keyof typeof ICONS]} />
{/snippet}

{#if menu}
  <MenuList
    label="Pinned item actions"
    at={{ x: menu.x, y: menu.y }}
    items={entries(menu.key)}
    onclose={closeMenu}
  />
{/if}

{#if renaming}
  <Modal title="Rename card" onClose={() => (renaming = null)}>
    <form class="rename" onsubmit={rename}>
      <input
        use:selectAll
        bind:value={renaming.name}
        onkeydown={keepEscape}
        type="text"
        aria-label="Name on the card"
        autocomplete="off"
      />
      <button type="submit" class="choose">Save</button>
    </form>
  </Modal>
{/if}

{#if picking}
  <PinPicker
    {pins}
    onToggle={(pin) => void change((list) => toggled(list, pin))}
    onClose={() => (picking = false)}
  />
{/if}

<style>
  .pinned-tile {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
    overflow: hidden;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
  }
  .bar {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
  }
  .name {
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
  }
  .icon-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--size-control);
    min-height: var(--size-control);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .icon-button:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  ul {
    display: grid;
    flex: 1;
    grid-template-columns: repeat(auto-fill, minmax(var(--size-pin-card), 1fr));
    grid-auto-rows: min-content;
    gap: var(--space-2);
    min-height: var(--space-0);
    margin: var(--space-0);
    padding: var(--space-0) var(--space-3) var(--space-3);
    overflow-y: auto;
    list-style: none;
  }
  li {
    display: flex;
    min-width: var(--space-0);
  }
  .card {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
    min-width: var(--space-0);
    padding: var(--space-3);
    font: inherit;
    color: var(--color-text-muted);
    text-align: left;
    text-decoration: none;
    background: var(--color-bg-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .card:hover {
    border-color: var(--color-border-strong);
  }
  .title {
    display: -webkit-box;
    overflow: hidden;
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .detail {
    max-width: 100%;
    overflow: hidden;
    font-size: var(--font-size-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .empty {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    min-height: var(--space-0);
    margin: var(--space-0) var(--space-3) var(--space-3);
    padding: var(--space-3);
    overflow-y: auto;
    color: var(--color-text-muted);
    text-align: center;
    border: var(--border-width) dashed var(--color-border-strong);
    border-radius: var(--radius-md);
  }
  .empty p {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
  }
  .choose {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .rename {
    display: flex;
    gap: var(--space-2);
  }
  .rename input {
    flex: 1;
    min-width: var(--space-0);
    min-height: var(--size-control);
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-bg);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-md);
  }
  .error {
    margin: var(--space-0) var(--space-3) var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-danger);
  }
</style>
