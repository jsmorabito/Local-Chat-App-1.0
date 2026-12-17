<script lang="ts">
  // Artifacts: the HTML pages the assistant makes (a chart, a mock-up, your design system). Each is
  // a file in an Artifacts folder: in the project's folder when it belongs to a project, else in
  // the agent folder. Every page runs in a frame with no network and no access to this app: it
  // can draw and run its own script, nothing else.
  import ConfirmDialog from "../components/ConfirmDialog.svelte";
  import Badge from "../components/ui/Badge.svelte";
  import Button from "../components/ui/Button.svelte";
  import EmptyState from "../components/ui/EmptyState.svelte";
  import Notice from "../components/ui/Notice.svelte";
  import SegmentedControl from "../components/ui/SegmentedControl.svelte";
  import TextField from "../components/ui/TextField.svelte";
  import {
    artifactUrl,
    getSettings,
    listArtifacts,
    trashArtifact,
    type ArtifactListing,
  } from "../lib/backend";
  import { href } from "../lib/router";

  interface Props {
    /** `<library id>/<path>` of the open artifact. */
    artifact?: string;
  }
  let { artifact: openKey }: Props = $props();

  let items = $state<ArtifactListing[]>([]);
  /** Library folders on disk, by id, to show where an artifact's file is. */
  let folders = $state(new Map<string, string>());
  let loaded = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let removing = $state<ArtifactListing | null>(null);
  let filter = $state("all");
  let query = $state("");

  const keyOf = (a: ArtifactListing) => `${a.libraryId}/${a.path}`;
  const open = $derived(items.find((a) => keyOf(a) === openKey));

  async function load() {
    try {
      items = await listArtifacts();
      const { settings } = await getSettings();
      folders = new Map(settings.libraries.map((l) => [l.id, l.path]));
      error = null;
    } catch (e) {
      error = String(e);
    } finally {
      loaded = true;
    }
  }
  $effect(() => {
    void load();
    // A page made while you were somewhere else shows up when you come back.
    const again = () => void load();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  });

  const shown = $derived(
    items.filter((a) => {
      if (filter === "projects" && a.project === null) return false;
      if (filter === "general" && a.project !== null) return false;
      const q = query.trim().toLowerCase();
      return !q || `${a.title} ${a.project ?? ""}`.toLowerCase().includes(q);
    }),
  );

  const dateOf = (ms: number | null) =>
    ms === null
      ? ""
      : new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  const fullPath = (a: ArtifactListing) => {
    const root = folders.get(a.libraryId);
    return root ? `${root.replace(/\/+$/, "")}/${a.path}` : a.path;
  };

  async function copyPath(a: ArtifactListing) {
    try {
      await navigator.clipboard.writeText(fullPath(a));
      notice = "Copied the file's path.";
    } catch {
      notice = fullPath(a);
    }
  }

  async function remove(a: ArtifactListing) {
    removing = null;
    try {
      await trashArtifact(a.libraryId, a.path);
      notice = `“${a.title}” moved to the library's trash.`;
      location.hash = href({ name: "artifacts" });
    } catch (e) {
      error = String(e);
    }
    await load();
  }
</script>

<main class="artifacts" class:viewing={!!open}>
  {#if open}
    <div class="top">
      <a class="back" href={href({ name: "artifacts" })}>← Artifacts</a>
      <h1>{open.title}</h1>
      <Badge tone={open.project ? "accent" : "neutral"}>{open.project ?? "General"}</Badge>
      <span class="spacer"></span>
      <Button size="sm" onclick={() => copyPath(open)}>Copy path</Button>
      <Button size="sm" variant="danger" onclick={() => (removing = open ?? null)}>Delete</Button>
    </div>
    {#if error}<Notice tone="danger">{error}</Notice>{/if}
    {#if notice}<Notice tone="info">{notice}</Notice>{/if}
    {#key `${keyOf(open)}:${open.modifiedMs}`}
      <iframe
        class="page"
        title={open.title}
        src={artifactUrl(open.libraryId, open.path)}
        sandbox="allow-scripts"
      ></iframe>
    {/key}
  {:else}
    <div class="top">
      <h1>Artifacts</h1>
      <span class="spacer"></span>
      <Button size="sm" onclick={load}>Refresh</Button>
    </div>
    <p class="hint">
      Pages the assistant makes for you: a chart, a mock-up, a view of your design system. Ask for
      one in any chat. One for a project is saved in that project's <code>Artifacts</code> folder, any
      other in your agent folder's.
    </p>
    {#if error}<Notice tone="danger">{error}</Notice>{/if}
    {#if notice}<Notice tone="info">{notice}</Notice>{/if}
    {#if items.length > 0}
      <div class="bar">
        <SegmentedControl
          label="Show"
          bind:value={filter}
          options={[
            { value: "all", label: "All" },
            { value: "projects", label: "Projects" },
            { value: "general", label: "General" },
          ]}
        />
        <TextField bind:value={query} placeholder="Search" aria-label="Search artifacts" />
      </div>
    {/if}
    {#if loaded && items.length === 0}
      <EmptyState title="No artifacts yet">
        Ask the assistant to build a page, such as “make an HTML page that shows my design system”.
        Say which project it is for, or start the chat in that project.
      </EmptyState>
    {:else if loaded && shown.length === 0}
      <EmptyState title="Nothing matches" />
    {:else}
      <ul class="cards">
        {#each shown as a (keyOf(a))}
          <li>
            <a class="card" href={href({ name: "artifacts", artifact: keyOf(a) })}>
              <span class="preview">
                <iframe
                  title="Preview of {a.title}"
                  src={artifactUrl(a.libraryId, a.path)}
                  sandbox="allow-scripts"
                  loading="lazy"
                  tabindex="-1"
                  aria-hidden="true"
                ></iframe>
              </span>
              <span class="name">{a.title}</span>
              <span class="meta">{a.project ?? "General"} · {dateOf(a.modifiedMs)}</span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</main>

{#if removing}
  <ConfirmDialog
    title="Delete this artifact?"
    confirmLabel="Delete"
    danger
    onConfirm={() => removing && remove(removing)}
    onCancel={() => (removing = null)}
  >
    “{removing.title}” moves to the trash in {removing.libraryLabel}. You can get it back from
    there.
  </ConfirmDialog>
{/if}

<style>
  .artifacts {
    padding: var(--space-8);
    padding-top: calc(var(--size-titlebar) + var(--space-8));
    overflow-y: auto;
  }
  .artifacts.viewing {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    overflow: hidden;
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  h1 {
    margin: var(--space-0);
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
  }
  .back {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
    text-decoration: none;
  }
  .spacer {
    flex: 1;
  }
  .hint {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
    max-width: var(--size-content-max);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin: var(--space-4) var(--space-0);
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--size-card-min), 1fr));
    gap: var(--space-4);
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding-bottom: var(--space-3);
    overflow: hidden;
    color: inherit;
    text-decoration: none;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .card:hover {
    border-color: var(--color-border-strong);
  }
  .preview {
    display: block;
    height: var(--size-artifact-preview);
    overflow: hidden;
    background: var(--color-bg-subtle);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .preview iframe {
    width: var(--size-artifact-zoom);
    height: var(--size-artifact-zoom);
    border: 0;
    background: var(--color-surface);
    transform: scale(0.25);
    transform-origin: 0 0;
    pointer-events: none;
  }
  .name {
    padding: var(--space-0) var(--space-3);
    font-weight: var(--font-weight-semibold);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    padding: var(--space-0) var(--space-3);
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  .page {
    flex: 1;
    width: 100%;
    min-height: 0;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
</style>
