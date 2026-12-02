<script lang="ts">
  // A small square with the connector's first letter, so a list of them is easy to scan.
  interface Props {
    name: string;
  }
  let { name }: Props = $props();
</script>

<span class="badge" aria-hidden="true">{name.trim().slice(0, 1).toUpperCase()}</span>

<style>
  .badge {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: var(--size-control);
    height: var(--size-control);
    color: var(--color-accent);
    background: var(--color-accent-subtle);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-semibold);
  }
</style>
