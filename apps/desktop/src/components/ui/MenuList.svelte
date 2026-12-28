<script lang="ts" module>
  import type { Snippet } from "svelte";

  /** An action in a menu. */
  export interface MenuItem {
    type?: "item";
    label: string;
    onselect: () => void;
    danger?: boolean;
    disabled?: boolean;
    /** A shortcut shown at the right, such as "R". */
    hint?: string;
    /** A small tag after the label, such as "Custom". */
    tag?: string;
    /** Makes it a choice among several: ticked when true, false when another is picked. */
    checked?: boolean;
    /** With `checked`: one of several you can tick on and off. It stays open when you pick it. */
    multi?: boolean;
    /** Drawn before the label; it gets the item, so one snippet can serve a whole list. */
    icon?: Snippet<[MenuItem]>;
    /** Anything you want back from the item, such as which choice it is. */
    id?: string;
  }

  /** One line in a menu. */
  export type MenuEntry =
    | MenuItem
    | { type: "separator" }
    | { type: "heading"; label: string }
    /** A line that opens a short list of choices beside it, or right under it where there is no
     *  room (and in the floating window). `value` is what is chosen now, shown on the line. */
    | { type: "submenu"; label: string; items: MenuItem[]; menuLabel?: string; value?: string }
    /** Anything else a menu needs, such as a date picker. */
    | { type: "custom"; content: Snippet };
</script>

<script lang="ts">
  // The popup of a menu: a column of actions with the keyboard behaviour people expect from one
  // (WAI-ARIA menu pattern). Up and Down move, Home and End jump, Enter picks, Escape closes and
  // Tab leaves. It closes on a press outside it and when the window loses focus. Menu puts a button
  // in front of it; some places have their own button and use this directly.
  import { tick } from "svelte";

  let {
    items,
    label,
    onclose,
    at,
    placement = "below-end",
    ignore,
    autofocus = "first",
    glass = false,
    id,
  }: {
    items: MenuEntry[];
    /** What the menu is called for a screen reader. */
    label: string;
    /** Called when it should go away; `refocus` says whether focus should return to the button. */
    onclose: (refocus: boolean) => void;
    /** Draws it at a fixed point in the window (for a menu opened where you clicked). */
    at?: { x: number; y: number };
    /** Where it sits against a positioned parent when `at` is not given. */
    placement?: "below-end" | "below-start" | "above-start" | "above-end" | "below-center";
    /** A press inside this element (or on anything matching this selector) does not close the menu, such as the button that opened it. */
    ignore?: Element | string | null | undefined;
    /** Which item gets focus when it opens: the ticked one or the first, the last, or none. */
    autofocus?: "first" | "last" | "none";
    /** The frosted look the floating window uses, instead of the plain raised surface. */
    glass?: boolean;
    id?: string;
  } = $props();

  let root = $state<HTMLElement>();
  let opened = $state<string | null>(null);

  // Items, plus anything marked data-menu-focus (a date input in a custom row, say).
  const FOCUSABLE = '[role^="menuitem"]:not(:disabled), [data-menu-focus]:not(:disabled)';
  const focusable = () => [...(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
  /** What Up and Down walk through: a submenu beside the menu is a list of its own. */
  function level(from: Element | null) {
    const beside = from?.closest(".sub.fly");
    return beside
      ? [...beside.querySelectorAll<HTMLElement>(FOCUSABLE)]
      : focusable().filter((el) => !el.closest(".sub.fly"));
  }

  // Passing over another line on the way to a submenu shouldn't shut it at once.
  const CLOSE_AFTER_MS = 200;
  let closing: ReturnType<typeof setTimeout> | undefined;
  const keepSub = () => clearTimeout(closing);
  function closeSubSoon() {
    clearTimeout(closing);
    closing = setTimeout(() => (opened = null), CLOSE_AFTER_MS);
  }
  $effect(() => () => clearTimeout(closing));

  async function openSub(label: string, trigger: HTMLElement, focus: boolean) {
    keepSub();
    opened = label;
    if (!focus) return;
    await tick();
    const sub = trigger.nextElementSibling;
    const items = [...(sub?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    (items.find((el) => el.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
  }
  function closeSub(sub: Element) {
    (sub.previousElementSibling as HTMLElement | null)?.focus();
    opened = null;
  }

  /** Puts a submenu beside the menu. Without room on either side it stays under its line. */
  function fly(node: HTMLElement) {
    if (glass || !root) return;
    const menu = root.getBoundingClientRect();
    const line = (node.previousElementSibling as HTMLElement).getBoundingClientRect();
    node.classList.add("fly");
    const { offsetWidth: width, offsetHeight: height } = node;
    const gap = 4;
    let x = menu.right + gap;
    if (x + width > window.innerWidth) x = menu.left - gap - width;
    if (x < 0) {
      node.classList.remove("fly");
      return;
    }
    const y = Math.max(gap, Math.min(line.top - gap, window.innerHeight - height - gap));
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    // An ancestor can make "fixed" mean fixed to itself, so correct by where it really landed.
    const at = node.getBoundingClientRect();
    node.style.left = `${2 * x - at.left}px`;
    node.style.top = `${2 * y - at.top}px`;
  }

  $effect(() => {
    if (autofocus === "none") return;
    const list = focusable();
    const ticked = list.find((el) => el.getAttribute("aria-checked") === "true");
    (autofocus === "last" ? list[list.length - 1] : (ticked ?? list[0]))?.focus();
  });

  /** Is this inside the menu, or the button that opened it? */
  function inside(t: EventTarget | null) {
    const el = t as Element | null;
    if (!el || !root) return false;
    if (root.contains(el)) return true;
    return typeof ignore === "string" ? !!el.closest?.(ignore) : !!ignore?.contains(el);
  }

  function onkeydown(e: KeyboardEvent) {
    const current = document.activeElement as HTMLElement;
    const sub = current.closest(".sub");
    if (e.key === "ArrowRight" && current.getAttribute("aria-haspopup") === "menu") {
      e.preventDefault();
      void openSub(current.dataset.sub!, current, true);
      return;
    }
    if (e.key === "ArrowLeft" && sub) {
      e.preventDefault();
      closeSub(sub);
      return;
    }
    const list = level(current);
    const i = list.indexOf(current);
    // In a text or date field the arrows belong to the field; Tab walks on through it.
    const inField = (e.target as Element).closest?.("[data-menu-focus]") !== null;
    if (e.key === "Tab") {
      // Back to the button, so Tab carries on from there. Fields inside the menu keep Tab.
      if (!inField) onclose(true);
    } else if (inField && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      return;
    } else if (e.key === "Home") {
      e.preventDefault();
      list[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      list[list.length - 1]?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      list[(i + 1) % list.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      list[(i - 1 + list.length) % list.length]?.focus();
    }
  }

  function choose(entry: MenuItem) {
    if (entry.multi) {
      entry.onselect();
      return;
    }
    // The action first: closing can drop what it works on (a row's menu goes with its row).
    entry.onselect();
    onclose(true);
  }
</script>

<!-- A press outside closes it, caught before anything else can stop it. -->
<svelte:window
  onkeydowncapture={(e) => {
    // Escape works wherever focus is, and closes only the menu: the page's own Escape
    // handling (closing a window, say) does not also run.
    if (e.key !== "Escape") return;
    // Only when focus is in the menu or its button (or nowhere): elsewhere the page's own
    // Escape handling is not ours to stop.
    const t = e.target as Element;
    const nowhere = t === document.body || t === document.documentElement;
    if (!nowhere && !inside(t)) return;
    e.preventDefault();
    e.stopPropagation();
    // In a submenu beside the menu, Escape goes back one step.
    const sub = t.closest?.(".sub.fly");
    if (sub) closeSub(sub);
    else onclose(true);
  }}
  onpointerdowncapture={(e) => {
    if (root && !inside(e.target)) onclose(false);
  }}
  onblur={() => onclose(false)}
/>

{#snippet row(entry: MenuItem)}
  <button
    type="button"
    role={entry.checked === undefined
      ? "menuitem"
      : entry.multi
        ? "menuitemcheckbox"
        : "menuitemradio"}
    aria-checked={entry.checked}
    class:danger={entry.danger}
    class:on={entry.checked && !entry.multi}
    disabled={entry.disabled}
    onclick={() => choose(entry)}
    onpointerenter={(e) => (e.currentTarget.closest(".sub") ? keepSub() : closeSubSoon())}
  >
    {#if entry.multi}<span class="box" class:ticked={entry.checked} aria-hidden="true"
        >{#if entry.checked}✓{/if}</span
      >{/if}
    {#if entry.icon}{@render entry.icon(entry)}{/if}
    <span class="text">{entry.label}</span>
    {#if entry.tag}<span class="tag">{entry.tag}</span>{/if}
    {#if entry.hint}<kbd>{entry.hint}</kbd>{/if}
  </button>
{/snippet}

<div
  class="menu {at ? 'fixed' : placement}"
  class:glass
  role="menu"
  aria-label={label}
  {id}
  bind:this={root}
  {onkeydown}
  onfocusout={(e) => {
    // Focus walked out of the menu (Tab from a field inside it): it has done its job.
    const to = e.relatedTarget as Node | null;
    if (to && root && !root.contains(to) && !inside(to)) onclose(false);
  }}
  tabindex="-1"
  style:left={at ? `${at.x}px` : undefined}
  style:top={at ? `${at.y}px` : undefined}
>
  {#each items as entry, n (n)}
    {#if entry.type === "separator"}
      <hr />
    {:else if entry.type === "heading"}
      <p class="heading">{entry.label}</p>
    {:else if entry.type === "custom"}
      {@render entry.content()}
    {:else if entry.type === "submenu"}
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={opened === entry.label}
        data-sub={entry.label}
        onpointerenter={(e) => {
          if (!glass) void openSub(entry.label, e.currentTarget, false);
        }}
        onclick={(e) => {
          const trigger = e.currentTarget;
          // A second press folds it away again where it sits under its line.
          if (opened === entry.label && glass && e.detail > 0) opened = null;
          // Picked with the keyboard (no click count): go into it.
          else void openSub(entry.label, trigger, e.detail === 0);
        }}
      >
        <span class="text">{entry.label}</span>
        {#if entry.value}<span class="value">{entry.value}</span>{/if}
        <span class="chevron" aria-hidden="true">›</span>
      </button>
      {#if opened === entry.label}
        <div
          class="sub"
          role="menu"
          tabindex="-1"
          aria-label={entry.menuLabel ?? entry.label}
          use:fly
          onpointerenter={keepSub}
        >
          {#each entry.items as sub (sub.label)}{@render row(sub)}{/each}
        </div>
      {/if}
    {:else}
      {@render row(entry as MenuItem)}
    {/if}
  {/each}
</div>

<style>
  .menu {
    position: absolute;
    z-index: var(--z-menu);
    display: flex;
    flex-direction: column;
    min-width: var(--size-menu-min);
    max-height: var(--size-menu-max-height);
    padding: var(--space-1);
    overflow-y: auto;
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  .menu.glass {
    background: var(--color-glass-menu);
    backdrop-filter: blur(var(--size-blur-menu)) saturate(1.6);
    border-color: var(--color-glass-edge);
  }
  .menu.glass button:hover:not(:disabled),
  .menu.glass button:focus-visible {
    background: var(--color-glass-hover);
  }
  .menu:focus {
    outline: none;
  }
  .fixed {
    position: fixed;
  }
  .below-end {
    top: calc(100% + var(--space-1));
    right: var(--space-0);
  }
  .below-start {
    top: calc(100% + var(--space-1));
    left: var(--space-0);
  }
  .below-center {
    top: calc(100% + var(--space-1));
    right: var(--space-0);
    left: var(--space-0);
    width: max-content;
    margin-inline: auto;
  }
  .above-start {
    bottom: calc(100% + var(--space-2));
    left: var(--space-0);
  }
  .above-end {
    bottom: calc(100% + var(--space-2));
    right: var(--space-0);
  }
  button {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button:hover:not(:disabled),
  button:focus-visible {
    background: var(--color-bg-subtle);
  }
  button:disabled {
    opacity: var(--opacity-disabled);
    cursor: default;
  }
  .danger {
    color: var(--color-danger);
  }
  .on {
    color: var(--color-accent);
    font-weight: var(--font-weight-medium);
  }
  .box {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: var(--size-icon);
    height: var(--size-icon);
    font-size: var(--font-size-xs);
    color: var(--color-on-accent);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-sm);
  }
  .box.ticked {
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
  .text {
    flex: 1;
  }
  .tag {
    padding: var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-accent);
    background: var(--color-accent-subtle);
    border-radius: var(--radius-sm);
  }
  kbd {
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  hr {
    margin: var(--space-1) var(--space-0);
    border: none;
    border-top: var(--border-width) solid var(--color-border);
  }
  .heading {
    margin: var(--space-0);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .sub {
    display: flex;
    flex-direction: column;
    padding-left: var(--space-3);
  }
  .sub:global(.fly) {
    position: fixed;
    z-index: var(--z-menu);
    box-sizing: border-box;
    min-width: var(--size-menu-min);
    max-height: var(--size-menu-max-height);
    padding: var(--space-1);
    overflow-y: auto;
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  button[aria-expanded="true"] {
    background: var(--color-bg-subtle);
  }
  .value,
  .chevron {
    color: var(--color-text-muted);
  }
</style>
