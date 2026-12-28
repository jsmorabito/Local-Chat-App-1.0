<script lang="ts">
  // A project's pages (those in its Artifacts folder) and the reports that are about it.
  import Notice from "./ui/Notice.svelte";
  import Spinner from "./ui/Spinner.svelte";
  import {
    listArtifacts,
    listReports,
    type ArtifactListing,
    type ReportListing,
  } from "../lib/backend";
  import type { LoadedProject } from "../lib/projects";
  import { isAbout } from "../lib/projectReports";
  import { href } from "../lib/router";

  let { project }: { project: LoadedProject } = $props();

  let pages = $state<ArtifactListing[]>([]);
  let reports = $state<ReportListing[]>([]);
  let error = $state<string | null>(null);
  let loaded = $state(false);

  $effect(() => {
    const open = project;
    let gone = false;
    Promise.all([listArtifacts(), listReports()]).then(
      ([artifacts, list]) => {
        if (gone) return;
        const inside = `${open.folder}/Artifacts/`;
        pages = artifacts.filter(
          (a) => a.libraryId === open.libraryId && a.path.startsWith(inside),
        );
        reports = list.reports.filter((r) => isAbout(r, open));
        loaded = true;
      },
      (e) => {
        if (gone) return;
        error = String(e);
        loaded = true;
      },
    );
    return () => (gone = true);
  });

  const day = (ms: number | null) =>
    ms === null
      ? ""
      : new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
</script>

{#snippet rows(
  title: string,
  list: { key: string; title: string; to: string; at: number | null }[],
)}
  <section aria-label={title}>
    <h2>{title} <span>{list.length}</span></h2>
    <ul>
      {#each list as item (item.key)}
        <li>
          <a href={item.to}>{item.title}</a>
          <span class="when">{day(item.at)}</span>
        </li>
      {/each}
    </ul>
  </section>
{/snippet}

{#if error}
  <Notice tone="warning">Couldn't read artifacts: {error}</Notice>
{:else if !loaded}
  <Spinner />
{:else}
  {#if pages.length > 0}
    {@render rows(
      "Pages",
      pages.map((a) => ({
        key: a.path,
        title: a.title,
        to: href({ name: "artifacts", artifact: `${a.libraryId}/${a.path}` }),
        at: a.modifiedMs,
      })),
    )}
  {/if}
  {#if reports.length > 0}
    {@render rows(
      "Reports",
      reports.map((r) => ({
        key: r.path,
        title: r.title,
        to: href({ name: "artifacts", report: `${r.libraryId}/${r.path}` }),
        at: r.modifiedMs,
      })),
    )}
  {/if}
  {#if pages.length === 0 && reports.length === 0}
    <p class="hint">Nothing for this project yet.</p>
  {/if}
  <p class="hint">
    Pages made in this project's chats show here. So do reports that name it: with
    <code>project: {project.name}</code>, a tag or a <code>[[{project.name}]]</code> link, or in a folder
    of that name in your reports folder.
  </p>
{/if}

<style>
  h2 {
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-semibold);
  }
  h2 span,
  .hint,
  .when {
    color: var(--color-text-muted);
    font-weight: var(--font-weight-regular);
  }
  .hint,
  .when,
  code {
    font-size: var(--font-size-xs);
  }
  code {
    font-family: var(--font-mono);
  }
  ul {
    list-style: none;
    margin: var(--space-1) var(--space-0) var(--space-0);
    padding: var(--space-0);
  }
  li {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
  }
  a {
    min-width: 0;
    overflow-wrap: anywhere;
    color: var(--color-text);
    text-decoration: none;
  }
  a:hover {
    color: var(--color-accent);
  }
  .when {
    flex: none;
  }
</style>
