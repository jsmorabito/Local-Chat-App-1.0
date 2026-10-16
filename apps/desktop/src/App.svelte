<script lang="ts">
  import StyleGuide from "./StyleGuide.svelte";

  // Hash routes until the layout shell (task 2.3) adds real navigation.
  let route = $state(location.hash);
  $effect(() => {
    const update = () => (route = location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  });
</script>

{#if route === "#/styleguide"}
  <StyleGuide />
{:else}
  <main>
    <h1>Local Chat</h1>
    <p><a href="#/styleguide">Design tokens</a></p>
  </main>
{/if}

<style>
  main {
    padding: var(--space-8);
  }
  h1 {
    font-size: var(--font-size-2xl);
    font-weight: var(--font-weight-semibold);
  }
  a {
    color: var(--color-accent);
  }
</style>
