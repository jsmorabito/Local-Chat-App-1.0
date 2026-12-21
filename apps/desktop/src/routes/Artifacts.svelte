<script lang="ts">
  // Artifacts: the HTML pages the assistant makes (a chart, a mock-up, your design system). Each is
  // a file in an Artifacts folder: in the project's folder when it belongs to a project, else in
  // the agent folder. Every page runs in a frame with no network and no access to this app: it
  // can draw and run its own script, nothing else. Below them is a Reports section: the notes in
  // the agent folder's reports folder, shown as Markdown.
  import ConfirmDialog from "../components/ConfirmDialog.svelte";
  import Markdown from "../components/Markdown.svelte";
  import Badge from "../components/ui/Badge.svelte";
  import Button from "../components/ui/Button.svelte";
  import EmptyState from "../components/ui/EmptyState.svelte";
  import Notice from "../components/ui/Notice.svelte";
  import Menu from "../components/ui/Menu.svelte";
  import SegmentedControl from "../components/ui/SegmentedControl.svelte";
  import TextField from "../components/ui/TextField.svelte";
  import type { MenuEntry } from "../components/ui/MenuList.svelte";
  import {
    artifactUrl,
    getSettings,
    listArtifacts,
    listReports,
    readReferenceFile,
    trashArtifact,
    type ArtifactListing,
    type ReportList,
    type ReportListing,
  } from "../lib/backend";
  import { href } from "../lib/router";

  interface Props {
    /** `<library id>/<path>` of the open artifact. */
    artifact?: string;
    /** `<library id>/<path>` of the open report. */
    report?: string;
  }
  let { artifact: openKey, report: reportKey }: Props = $props();

  let items = $state<ArtifactListing[]>([]);
  /** Library folders on disk, by id, to show where an artifact's file is. */
  let folders = $state(new Map<string, string>());
  let loaded = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let removing = $state<ArtifactListing | null>(null);
  /** What to show: everything, only artifacts, or only reports. */
  let kind = $state("all");
  /** Which project's artifacts to show: "" for any, `GENERAL`, or a project's name. */
  let project = $state("");
  let query = $state("");

  const GENERAL = "\u0000general";

  let reportList = $state<ReportList>({ libraryLabel: null, folder: "Reports", reports: [] });
  let reportText = $state<{ key: string; text: string; truncated: boolean } | null>(null);

  const keyOf = (a: { libraryId: string; path: string }) => `${a.libraryId}/${a.path}`;
  const open = $derived(items.find((a) => keyOf(a) === openKey));
  const openReport = $derived(reportList.reports.find((r) => keyOf(r) === reportKey));

  async function load() {
    try {
      items = await listArtifacts();
      reportList = await listReports();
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

  const projectNames = $derived(
    [...new Set(items.flatMap((a) => (a.project === null ? [] : [a.project])))].sort((a, b) =>
      a.localeCompare(b),
    ),
  );
  const filterItems = $derived<MenuEntry[]>([
    { label: "All projects", checked: project === "", onselect: () => (project = "") },
    { label: "General", checked: project === GENERAL, onselect: () => (project = GENERAL) },
    ...projectNames.map((name) => ({
      label: name,
      checked: project === name,
      onselect: () => (project = name),
    })),
  ]);
  const projectLabel = $derived(
    project === "" ? "Filter" : project === GENERAL ? "General" : project,
  );

  const shown = $derived(
    kind === "reports"
      ? []
      : items.filter((a) => {
          if (project === GENERAL && a.project !== null) return false;
          if (project !== "" && project !== GENERAL && a.project !== project) return false;
          const q = query.trim().toLowerCase();
          return !q || `${a.title} ${a.project ?? ""}`.toLowerCase().includes(q);
        }),
  );
  // Reports belong to the agent folder, not a project, so picking a project hides them.
  const reportsVisible = $derived(kind !== "artifacts" && (project === "" || project === GENERAL));
  const shownReports = $derived(
    !reportsVisible
      ? []
      : reportList.reports.filter((r) => {
          const q = query.trim().toLowerCase();
          return !q || `${r.title} ${r.group ?? ""}`.toLowerCase().includes(q);
        }),
  );

  // The open report's text, read when it is chosen and again when its file changes.
  $effect(() => {
    const r = openReport;
    if (!r) {
      reportText = null;
      return;
    }
    const key = `${keyOf(r)}:${r.modifiedMs}`;
    let current = true;
    readReferenceFile(r.libraryId, r.path).then(
      ({ text, truncated }) => {
        if (current) reportText = { key, text, truncated };
      },
      (e) => {
        if (current) error = String(e);
      },
    );
    return () => {
      current = false;
    };
  });

  const dateOf = (ms: number | null) =>
    ms === null
      ? ""
      : new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  const fullPath = (a: { libraryId: string; path: string }) => {
    const root = folders.get(a.libraryId);
    return root ? `${root.replace(/\/+$/, "")}/${a.path}` : a.path;
  };

  async function copyPath(a: { libraryId: string; path: string }) {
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

<main class="artifacts" class:viewing={!!open} class:reading={!!openReport}>
  {#if openReport}
    <div class="top">
      <a class="back" href={href({ name: "artifacts" })}>← Artifacts</a>
      <h1>{openReport.title}</h1>
      <Badge tone="neutral">Report</Badge>
      <span class="spacer"></span>
      <Button size="sm" onclick={() => openReport && copyPath(openReport)}>Copy path</Button>
    </div>
    {#if error}<Notice tone="danger">{error}</Notice>{/if}
    {#if notice}<Notice tone="info">{notice}</Notice>{/if}
    <div class="report">
      {#if reportText?.key === `${keyOf(openReport)}:${openReport.modifiedMs}`}
        {#if reportText.truncated}
          <Notice tone="info">This report is long, so only its start is shown.</Notice>
        {/if}
        <Markdown text={reportText.text} />
      {/if}
    </div>
  {:else if open}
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
    {#if items.length > 0 || reportList.reports.length > 0}
      <div class="bar">
        <SegmentedControl
          label="Show"
          bind:value={kind}
          options={[
            { value: "all", label: "All" },
            { value: "artifacts", label: "Artifacts" },
            { value: "reports", label: "Reports" },
          ]}
        />
        <Menu label="Filter by project" items={filterItems} placement="below-start">
          {#snippet trigger()}{projectLabel}{/snippet}
        </Menu>
        <TextField bind:value={query} placeholder="Search" aria-label="Search artifacts" />
      </div>
    {/if}
    {#if loaded && items.length === 0 && reportList.reports.length === 0}
      <EmptyState title="No artifacts yet">
        Ask the assistant to build a page, such as “make an HTML page that shows my design system”.
        Say which project it is for, or start the chat in that project.
      </EmptyState>
    {:else if loaded && shown.length === 0 && shownReports.length === 0}
      <EmptyState title="Nothing matches" />
    {:else if shown.length > 0}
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
    {#if loaded && reportsVisible}
      <h2>Reports</h2>
      {#if reportList.libraryLabel === null}
        <p class="hint">
          Choose an agent folder in Settings › Libraries, and the notes the assistant saves in its
          <code>{reportList.folder}</code> folder are listed here.
        </p>
      {:else if reportList.reports.length === 0}
        <p class="hint">
          Nothing in the <code>{reportList.folder}</code> folder of {reportList.libraryLabel} yet. Ask
          the assistant to write a report and it saves it there.
        </p>
      {:else}
        <p class="hint">
          Notes in the <code>{reportList.folder}</code> folder of {reportList.libraryLabel}.
        </p>
        <ul class="reports">
          {#each shownReports as r (keyOf(r))}
            <li>
              <a class="report-row" href={href({ name: "artifacts", report: keyOf(r) })}>
                <span class="name">{r.title}</span>
                <span class="meta">{r.group ? `${r.group} · ` : ""}{dateOf(r.modifiedMs)}</span>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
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
  .artifacts.viewing,
  .artifacts.reading {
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
  h2 {
    margin: var(--space-8) var(--space-0) var(--space-1);
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
  }
  .reports {
    display: flex;
    flex-direction: column;
    max-width: var(--size-content-max);
    margin: var(--space-3) var(--space-0) var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .report-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-2) var(--space-3);
    color: inherit;
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  .report-row:hover {
    background: var(--color-bg-subtle);
  }
  .report-row .name,
  .report-row .meta {
    padding: var(--space-0);
  }
  .report-row .meta {
    flex: none;
  }
  .report {
    flex: 1;
    min-height: 0;
    padding: var(--space-4) var(--space-6);
    overflow-y: auto;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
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
