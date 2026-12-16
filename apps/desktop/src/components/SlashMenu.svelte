<script lang="ts">
  import type { SlashCommand } from "../lib/slashCommands";

  // The list above the message box while you type a slash. The box keeps the keyboard: it moves
  // the highlight and picks, so this only draws the list and takes a click.
  let {
    id,
    commands,
    active,
    onpick,
    onhover,
  }: {
    id: string;
    commands: SlashCommand[];
    active: number;
    onpick: (command: SlashCommand) => void;
    onhover: (index: number) => void;
  } = $props();
</script>

<ul {id} class="slash" role="listbox" aria-label="Commands">
  {#each commands as c, i (c.name)}
    <li
      id="{id}-{i}"
      role="option"
      aria-selected={i === active}
      class:active={i === active}
      onpointerdown={(e) => {
        // Keep the keyboard in the box.
        e.preventDefault();
        onpick(c);
      }}
      onpointermove={() => onhover(i)}
    >
      <span class="name">/{c.name}</span>
      <span class="desc">{c.description}</span>
    </li>
  {/each}
</ul>

<style>
  .slash {
    position: absolute;
    bottom: calc(100% + var(--space-2));
    left: var(--space-0);
    right: var(--space-0);
    z-index: var(--z-popover);
    margin: var(--space-0);
    padding: var(--space-1);
    list-style: none;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
  }
  li {
    display: flex;
    align-items: baseline;
    gap: var(--space-3);
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    font-size: var(--font-size-sm);
    cursor: pointer;
  }
  li.active {
    background: var(--color-accent-subtle);
  }
  .name {
    flex: none;
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }
  .desc {
    min-width: 0;
    overflow: hidden;
    color: var(--color-text-muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
