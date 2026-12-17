<script lang="ts">
  // Where a skill installed from GitHub came from, with a way to check for a newer version and
  // update it (docs/decisions.md, "Skill hub and bundles"). Nothing checks by itself. An update
  // replaces the folder only if none of its files were changed here.
  import Button from "./ui/Button.svelte";
  import { skillHubText } from "../lib/backend";
  import Notice from "./ui/Notice.svelte";
  import {
    skillHubCheck,
    skillHubSource,
    skillHubUpdate,
    type HubUpdateStatus,
  } from "../lib/backend";

  let { library, folder, onUpdated }: { library: string; folder: string; onUpdated?: () => void } =
    $props();

  let source = $state<{ repository: string; commit: string } | null>(null);
  let status = $state<HubUpdateStatus | null>(null);
  let busy = $state(false);
  /** The new version's SKILL.md, shown before you can update to it. */
  let preview = $state<string | null>(null);
  let seen = $state(false);
  let message = $state<string | null>(null);
  let error = $state<string | null>(null);

  async function load() {
    try {
      source = await skillHubSource(library, folder);
    } catch {
      source = null;
    }
  }
  $effect(() => {
    // A different skill: forget what was said about the last one.
    void [library, folder];
    status = null;
    preview = null;
    seen = false;
    message = null;
    error = null;
    void load();
  });

  async function check() {
    busy = true;
    error = message = null;
    try {
      preview = null;
      seen = false;
      status = await skillHubCheck(library, folder);
      if (status.status === "current") message = "This is the newest version.";
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  /** Reads the new SKILL.md. The update button only appears once it is on screen. */
  async function read() {
    const s = status;
    if (!s) return;
    busy = true;
    error = null;
    try {
      preview = await skillHubText(s.repository, s.latest, s.path);
      seen = true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  async function update() {
    const s = status;
    if (!s) return;
    busy = true;
    error = message = null;
    try {
      const commit = await skillHubUpdate(library, folder, s.latest);
      message = `Updated to ${commit.slice(0, 7)}.`;
      status = null;
      preview = null;
      seen = false;
      await load();
      onUpdated?.();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

{#if source}
  <div class="source">
    <p class="muted">
      From github.com/{source.repository} at {source.commit.slice(0, 7)}
      <Button size="sm" loading={busy} onclick={check}>Check for updates</Button>
    </p>
    {#if message}<p class="muted">{message}</p>{/if}
    {#if status?.status === "available"}
      {#if status.modified.length > 0}
        <Notice tone="warning">
          A newer version exists ({status.latest.slice(0, 7)}), but these files were changed here,
          and an update would erase them: {status.modified.join(", ")}.
        </Notice>
      {:else}
        <p class="muted">
          A newer version exists ({status.latest.slice(0, 7)}). Read what it says before you update:
          it is instructions the assistant will follow.
          {#if status.scripts}<strong>It includes scripts.</strong>{/if}
          {#if !seen}
            <Button size="sm" loading={busy} onclick={read}>Show new SKILL.md</Button>
          {:else}
            <Button size="sm" variant="primary" loading={busy} onclick={update}>Update</Button>
          {/if}
        </p>
        {#if preview !== null}<pre aria-label="New SKILL.md">{preview}</pre>{/if}
      {/if}
    {/if}
    {#if error}<Notice tone="warning">{error}</Notice>{/if}
  </div>
{/if}

<style>
  .source {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin-bottom: var(--space-2);
  }
  p {
    margin: var(--space-0);
  }
  pre {
    margin: var(--space-0);
    padding: var(--space-2);
    max-height: var(--size-composer-max);
    overflow: auto;
    font-size: var(--font-size-xs);
    color: var(--color-code-text);
    background: var(--color-code-bg);
    border-radius: var(--radius-sm);
    white-space: pre-wrap;
  }
  .muted {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
</style>
