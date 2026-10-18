<script lang="ts">
  // Finding MCP servers other apps already have (task 6.2b). Nothing is selected by default and
  // nothing is added until "Add selected"; secret values stay in Rust.
  import {
    importMcpServers,
    scanMcpImports,
    type McpImportScan,
    type McpServer,
  } from "../lib/backend";

  interface Props {
    onImported: (servers: McpServer[]) => void;
    onClose: () => void;
  }
  let { onImported, onClose }: Props = $props();

  let scan = $state<McpImportScan | null>(null);
  let picked = $state<string[]>([]);
  let error = $state<string | null>(null);
  let adding = $state(false);

  $effect(() => {
    scanMcpImports()
      .then((s) => (scan = s))
      .catch((e: unknown) => (error = String(e)));
  });

  const importable = (c: McpImportScan["candidates"][number]) => !c.problem && !c.alreadyAdded;

  function toggle(id: string, on: boolean) {
    picked = on ? [...picked, id] : picked.filter((p) => p !== id);
  }

  async function add() {
    adding = true;
    error = null;
    try {
      onImported(await importMcpServers(picked));
      onClose();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      adding = false;
    }
  }
</script>

<section class="import" aria-label="Servers from other apps">
  <h2>Servers from other apps</h2>
  <p class="hint">
    Found in the MCP settings of Claude Desktop, Claude Code, Cursor, Windsurf and VS Code. Each one
    starts a program or connects to a URL with your account's access, so pick only the ones you
    trust. Their saved tokens are copied into the keychain, never shown here.
  </p>
  {#if error}
    <p class="notice danger" role="alert">{error}</p>
  {/if}
  {#if !scan}
    <p class="hint" role="status">Looking…</p>
  {:else}
    {#each scan.problems as p (p.file)}
      <p class="notice warning" role="status">{p.app} ({p.file}): {p.problem}</p>
    {/each}
    {#if scan.candidates.length === 0}
      <p class="hint">No MCP servers found in other apps.</p>
    {:else}
      <ul class="candidates" aria-label="Servers found">
        {#each scan.candidates as c (c.id)}
          <li class:muted={!importable(c)}>
            <label>
              <input
                type="checkbox"
                checked={picked.includes(c.id)}
                disabled={!importable(c)}
                onchange={(e) => toggle(c.id, e.currentTarget.checked)}
              />
              <span class="name">{c.name}</span>
              <span class="app">from {c.app}</span>
            </label>
            <code class="what">{c.url ?? [c.command, ...c.args].join(" ")}</code>
            {#if c.envNames.length > 0}
              <span class="meta">Environment: {c.envNames.join(", ")}</span>
            {/if}
            {#if c.headerNames.length > 0}
              <span class="meta">Headers: {c.headerNames.join(", ")}</span>
            {/if}
            {#if c.alreadyAdded}
              <span class="meta">Already added</span>
            {:else if c.problem}
              <span class="meta problem">{c.problem}</span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
  <div class="actions">
    <button type="button" disabled={picked.length === 0 || adding} onclick={add}
      >{adding
        ? "Adding…"
        : picked.length > 0
          ? `Add selected (${picked.length})`
          : "Add selected"}</button
    >
    <button type="button" class="secondary" onclick={onClose}>Cancel</button>
  </div>
</section>

<style>
  .import {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin-bottom: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  h2 {
    margin: var(--space-0);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
  }
  .hint,
  .meta {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .meta.problem {
    color: var(--color-danger);
  }
  .candidates {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .candidates li {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .candidates li.muted {
    color: var(--color-text-muted);
  }
  label {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .name {
    font-weight: var(--font-weight-medium);
  }
  .app {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .what {
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    gap: var(--space-2);
  }
  button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button:disabled {
    background: var(--color-border-strong);
    cursor: default;
  }
  button.secondary {
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
  }
  .notice {
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  .notice.danger {
    color: var(--color-danger);
    background: var(--color-danger-subtle);
  }
  .notice.warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
</style>
