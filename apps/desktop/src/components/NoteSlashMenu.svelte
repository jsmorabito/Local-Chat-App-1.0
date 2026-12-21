<script lang="ts">
  import type { NoteCommand } from "../lib/noteSlash";

  // The list under the cursor while you type a slash in the floating note. The note keeps the
  // keyboard: it moves the highlight and picks, so this only draws the list and takes a click.
  let {
    commands,
    active,
    left,
    top,
    onpick,
    onhover,
    width = $bindable(0),
    height = $bindable(0),
  }: {
    commands: NoteCommand[];
    active: number;
    left: number;
    top: number;
    onpick: (command: NoteCommand) => void;
    onhover: (index: number) => void;
    /** The menu's size, so the note can keep it inside the window. */
    width?: number;
    height?: number;
  } = $props();

  let list: HTMLDivElement | undefined = $state(undefined);

  // Keep the highlighted row in view when the arrows move it past the edge.
  $effect(() => {
    void active;
    list?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  });
</script>

<div
  class="menu"
  role="listbox"
  aria-label="Insert"
  tabindex="-1"
  bind:this={list}
  bind:offsetWidth={width}
  bind:offsetHeight={height}
  style:left="{left}px"
  style:top="{top}px"
>
  {#each commands as c, i (c.id)}
    {#if i > 0 && commands[i - 1]?.group !== c.group}
      <div class="rule" role="presentation"></div>
    {/if}
    {#if i === 0 || commands[i - 1]?.group !== c.group}
      <div class="group" role="presentation">{c.group}</div>
    {/if}
    <div
      role="option"
      tabindex="-1"
      aria-selected={i === active}
      class="item"
      class:active={i === active}
      onpointerdown={(e) => {
        // Keep the keyboard in the note.
        e.preventDefault();
        onpick(c);
      }}
      onpointermove={() => onhover(i)}
    >
      <span class="glyph {c.glyphStyle ?? ''}" aria-hidden="true">{c.glyph}</span>
      <span>{c.label}</span>
    </div>
  {/each}
</div>

<style>
  /* Frosted glass, like the highlight toolbar and the window's other menus. */
  .menu {
    position: absolute;
    z-index: var(--z-popover);
    box-sizing: border-box;
    width: var(--size-slash-menu-width);
    max-height: var(--size-slash-menu-height);
    padding: var(--space-1);
    overflow-y: auto;
    font-size: var(--font-size-sm);
    background: var(--color-glass-menu);
    backdrop-filter: blur(var(--size-blur-menu)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-outline);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  .group {
    padding: var(--space-2) var(--space-2) var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .rule {
    height: var(--border-width);
    margin: var(--space-1) var(--space-0);
    background: var(--color-glass-outline);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2);
    color: var(--color-text);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .item.active {
    background: var(--color-glass-hover);
  }
  .glyph {
    flex: none;
    width: var(--space-5);
    text-align: center;
  }
  .glyph.bold {
    font-weight: var(--font-weight-bold);
  }
  .glyph.italic {
    font-style: italic;
  }
  .glyph.strike {
    text-decoration: line-through;
  }
  .glyph.mono {
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
  }
</style>
