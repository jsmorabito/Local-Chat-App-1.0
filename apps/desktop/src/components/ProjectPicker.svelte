<script lang="ts">
  // Which project a chat is in (task 8.2c, chat-format.md §7). Choosing one sets the chat's
  // `project-id` and `project`; "No project" clears them. The file stays where it is.
  import type { LoadedProject } from "../lib/projects";
  import { href } from "../lib/router";

  interface Props {
    projects: LoadedProject[];
    current: LoadedProject | undefined;
    /** The chat names a project (by id) that wasn't found. */
    missing: boolean;
    disabled: boolean;
    onChange: (project: LoadedProject | null) => void;
  }
  let { projects, current, missing, disabled, onChange }: Props = $props();

  const keyOf = (p: LoadedProject) => `${p.libraryId}/${p.folder}`;
  const value = $derived(current ? keyOf(current) : missing ? "missing" : "");
</script>

{#if projects.length > 0 || current || missing}
  <div class="project">
    <label>
      <span>Project</span>
      <select
        aria-label="Project"
        {value}
        {disabled}
        onchange={(e) => {
          const key = e.currentTarget.value;
          if (key === "missing") return;
          onChange(projects.find((p) => keyOf(p) === key) ?? null);
        }}
      >
        <option value="">No project</option>
        {#if missing}<option value="missing" disabled>A project that wasn't found</option>{/if}
        {#each projects as p (keyOf(p))}
          <option value={keyOf(p)}>{p.name}</option>
        {/each}
      </select>
    </label>
    {#if current}
      <a href={href({ name: "projects", project: keyOf(current) })}>Open project</a>
    {/if}
  </div>
{/if}

<style>
  .project {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-1) var(--space-6);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  label {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  select {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  a {
    color: var(--color-accent);
    text-decoration: none;
  }
</style>
