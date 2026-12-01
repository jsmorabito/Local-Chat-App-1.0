<script lang="ts">
  import type { ShortcutGroup } from "../lib/shortcuts";
  import Modal from "./Modal.svelte";

  let { groups, onClose }: { groups: ShortcutGroup[]; onClose: () => void } = $props();
</script>

<Modal title="Keyboard shortcuts" {onClose}>
  {#each groups as group (group.title)}
    <section>
      <h3>{group.title}</h3>
      <dl>
        {#each group.shortcuts as s (s.what)}
          <div class="row">
            <dt>{s.what}</dt>
            <dd>
              {#each s.keys as k, i (i)}<kbd>{k}</kbd>{/each}
            </dd>
          </div>
        {/each}
      </dl>
    </section>
  {/each}
</Modal>

<style>
  section + section {
    margin-top: var(--space-4);
  }
  h3 {
    margin: var(--space-0) var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-faint);
  }
  dl {
    margin: var(--space-0);
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-1) var(--space-0);
    font-size: var(--font-size-sm);
  }
  dd {
    display: flex;
    gap: var(--space-1);
    margin: var(--space-0);
  }
  kbd {
    min-width: var(--size-icon-md);
    padding: var(--space-0) var(--space-1);
    font: inherit;
    font-size: var(--font-size-xs);
    text-align: center;
    color: var(--color-text-muted);
    background: var(--color-bg-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
</style>
