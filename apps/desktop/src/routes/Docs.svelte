<script lang="ts">
  // The built-in documentation: a sidebar of pages with a search box, a breadcrumb, the page in a
  // centered column, and an outline of the page on the right. The pages are Markdown files in
  // `src/docs/` (see docs.ts for how they become this). It has its own window-wide layout, like
  // Settings, and "Open app" goes back to the chat.
  import Icon from "../components/Icon.svelte";
  import Markdown from "../components/Markdown.svelte";
  import Button from "../components/ui/Button.svelte";
  import { getSettings, saveSettings } from "../lib/backend";
  import {
    crumbs,
    decorateDoc,
    docHref,
    resolveLinks,
    searchDocs,
    type DocPage,
    type DocsIndex,
  } from "../lib/docs";
  import { docs as bundled } from "../lib/docsBundle";
  import { href } from "../lib/router";
  import { applyTheme, saveTheme, type Theme } from "../lib/theme";

  let {
    page: slug,
    heading,
    index = bundled,
  }: {
    /** The slug of the page to show; none shows the landing page. */
    page?: string;
    /** An anchor in the page to scroll to. */
    heading?: string;
    /** The pages; the ones built into the app unless a test passes its own. */
    index?: DocsIndex;
  } = $props();

  const page = $derived(slug ? index.bySlug.get(slug) : undefined);
  const missing = $derived(slug !== undefined && !page);
  const body = $derived(page ? resolveLinks(page.body, index) : "");
  const crumb = $derived(page ? crumbs(index, page) : []);

  let query = $state("");
  const hits = $derived(searchDocs(index, query));
  let scroller: HTMLDivElement | undefined = $state();
  /** The heading the outline marks: the last one that has scrolled to the top. */
  let activeHeading = $state("");

  const featured = $derived(index.pages.filter((p) => p.featured));
  const explore = $derived(index.pages.filter((p) => !p.featured && !p.parent));

  /** A group's pages show under their parent while the parent or one of them is open. */
  function open(parent: DocPage): boolean {
    return page?.slug === parent.slug || page?.parent === parent.slug;
  }

  // Coming to a page (or a link into one) starts at its top, or at the heading it names.
  $effect(() => {
    void slug;
    const target = heading;
    activeHeading = target ?? page?.headings[0]?.id ?? "";
    requestAnimationFrame(() => {
      const el = target
        ? scroller?.querySelector<HTMLElement>(`[id="${CSS.escape(target)}"]`)
        : null;
      if (el) el.scrollIntoView?.({ block: "start" });
      else scroller?.scrollTo?.({ top: 0 });
    });
  });

  function onscroll() {
    if (!scroller || !page) return;
    const top = scroller.getBoundingClientRect().top;
    let current = page.headings[0]?.id ?? "";
    for (const h of page.headings) {
      const el = scroller.querySelector<HTMLElement>(`[id="${CSS.escape(h.id)}"]`);
      if (el && el.getBoundingClientRect().top - top <= 80) current = h.id;
    }
    // At the end of a short page the last headings can't reach the top; the last one counts.
    if (
      scroller.scrollTop > 0 &&
      scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
    )
      current = page.headings.at(-1)?.id ?? current;
    activeHeading = current;
  }

  function jump(id: string) {
    activeHeading = id;
    scroller?.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`)?.scrollIntoView?.({
      block: "start",
      behavior: "smooth",
    });
  }

  function searchKey(e: KeyboardEvent) {
    if (e.key === "Escape") query = "";
    else if (e.key === "Enter" && hits[0]) {
      location.hash = docHref(hits[0].page.slug, hits[0].heading?.id);
      query = "";
    }
  }

  let copied = $state(false);
  async function copyPage() {
    if (!page) return;
    try {
      await navigator.clipboard.writeText(`# ${page.title}\n\n${page.body}`);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      // No clipboard in this window; the button just stays as it was.
    }
  }

  const prefersDark = () => matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  const isDark = () => {
    const set = document.documentElement.dataset.theme;
    return set ? set === "dark" : prefersDark();
  };
  let dark = $state(isDark());
  /** Follows the app's theme; the button changes it, as Settings › General does. */
  async function toggleTheme() {
    const next: Theme = dark ? "light" : "dark";
    applyTheme(next);
    saveTheme(next);
    dark = next === "dark";
    try {
      const { settings } = await getSettings();
      await saveSettings({ ...settings, theme: next });
    } catch {
      // The choice still holds until the app is closed.
    }
  }
</script>

<svelte:head>
  <title>{page ? `${page.title} – ` : ""}Interfacer Docs</title>
</svelte:head>

<div class="docs">
  <nav class="side" aria-label="Documentation">
    <a class="brand" href={docHref()}>Docs</a>
    <input
      class="search"
      type="search"
      placeholder="Search the docs"
      aria-label="Search the docs"
      bind:value={query}
      onkeydown={searchKey}
    />
    {#if query.trim()}
      <ul class="results" aria-label="Search results">
        {#each hits as hit (hit.page.slug + (hit.heading?.id ?? ""))}
          <li>
            <a
              class="hit"
              href={docHref(hit.page.slug, hit.heading?.id)}
              onclick={() => (query = "")}
            >
              <span class="hit-title">{hit.page.title}</span>
              {#if hit.heading}<span class="hit-where">{hit.heading.text}</span>{/if}
              <span class="hit-snippet">{hit.snippet}</span>
            </a>
          </li>
        {:else}
          <li class="none">Nothing found for “{query.trim()}”.</li>
        {/each}
      </ul>
    {:else}
      {#each index.sections as section (section.title)}
        <p class="group">{section.title}</p>
        <ul>
          {#each section.nodes as node (node.page.slug)}
            <li>
              <a
                class="link"
                class:current={page?.slug === node.page.slug}
                aria-current={page?.slug === node.page.slug ? "page" : undefined}
                href={docHref(node.page.slug)}
              >
                <Icon name={node.page.icon} />
                <span>{node.page.title}</span>
              </a>
              {#if node.children.length > 0 && open(node.page)}
                <ul class="children">
                  {#each node.children as child (child.slug)}
                    <li>
                      <a
                        class="link child"
                        class:current={page?.slug === child.slug}
                        aria-current={page?.slug === child.slug ? "page" : undefined}
                        href={docHref(child.slug)}>{child.title}</a
                      >
                    </li>
                  {/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ul>
      {/each}
    {/if}
  </nav>

  <div class="main">
    <header class="bar">
      <p class="crumbs">
        {#if page}
          {#each crumb as c, i (i)}
            {#if i > 0}<span class="sep" aria-hidden="true">/</span>{/if}
            {#if c.slug}
              <a href={docHref(c.slug)}>{c.label}</a>
            {:else}
              <span class:here={i === crumb.length - 1}>{c.label}</span>
            {/if}
          {/each}
        {:else}
          <span class="here">Home</span>
        {/if}
      </p>
      <div class="actions">
        <button
          type="button"
          class="icon-button"
          aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
          title={dark ? "Switch to light theme" : "Switch to dark theme"}
          onclick={toggleTheme}
        >
          <Icon name={dark ? "sun" : "moon"} />
        </button>
        {#if page}
          <Button size="sm" onclick={copyPage}>{copied ? "Copied" : "Copy page"}</Button>
        {/if}
        <Button size="sm" href={href({ name: "chat" })}>Open app</Button>
      </div>
    </header>

    <div class="scroller" bind:this={scroller} {onscroll}>
      {#if page}
        <div class="page">
          <article class="doc">
            <h1>{page.title}</h1>
            {#if page.summary}<p class="intro">{page.summary}</p>{/if}
            {#key page.slug}
              <Markdown text={body} decorate={(root) => decorateDoc(root, page.headings)} />
            {/key}
          </article>
          {#if page.headings.length > 0}
            <nav class="toc" aria-label="On this page">
              <ul>
                {#each page.headings as h (h.id)}
                  <li>
                    <a
                      class="toc-link"
                      class:sub={h.level === 3}
                      class:active={activeHeading === h.id}
                      href={docHref(page.slug, h.id)}
                      onclick={(e) => {
                        e.preventDefault();
                        jump(h.id);
                      }}>{h.text}</a
                    >
                  </li>
                {/each}
              </ul>
            </nav>
          {/if}
        </div>
      {:else if missing}
        <div class="landing">
          <h1>No page called “{slug}”</h1>
          <p class="intro"><a href={docHref()}>Go to the docs home.</a></p>
        </div>
      {:else}
        <div class="landing">
          <h1>Interfacer Docs</h1>
          <p class="intro">How Interfacer works, how to use it, and how it is built.</p>
          {#if featured.length > 0}
            <h2>Popular</h2>
            <ul class="cards">
              {#each featured as p (p.slug)}
                {@render card(p)}
              {/each}
            </ul>
          {/if}
          <h2>Explore Interfacer</h2>
          <ul class="cards">
            {#each explore as p (p.slug)}
              {@render card(p)}
            {/each}
          </ul>
        </div>
      {/if}
    </div>
  </div>
</div>

{#snippet card(p: DocPage)}
  <li>
    <a class="card" href={docHref(p.slug)}>
      <span class="card-art"><Icon name={p.icon} size="var(--size-icon-md)" /></span>
      <span class="card-text">
        <span class="card-title">{p.title}</span>
        <span class="card-summary">{p.summary}</span>
      </span>
    </a>
  </li>
{/snippet}

<style>
  .docs {
    display: grid;
    grid-template-columns: var(--size-sidebar) minmax(0, 1fr);
    height: 100%;
    background: var(--color-surface);
  }
  .side {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: calc(var(--size-titlebar) + var(--space-2)) var(--space-3) var(--space-4);
    overflow-y: auto;
    font-size: var(--font-size-sm);
    background: var(--color-surface);
    border-right: var(--border-width) solid var(--color-border);
  }
  .brand {
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
    text-decoration: none;
  }
  .search {
    margin: var(--space-3) var(--space-0) var(--space-2);
    padding: var(--space-1) var(--space-3);
    font: inherit;
    color: var(--color-text);
    background: var(--color-bg-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .side ul {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .group {
    margin: var(--space-5) var(--space-0) var(--space-1);
    padding: var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .link {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
    color: var(--color-text-muted);
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  .link:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .link.current {
    color: var(--color-text);
    background: var(--color-bg-subtle);
    font-weight: var(--font-weight-medium);
  }
  /* Nested pages hang off a line under their parent's icon. */
  .children {
    margin-left: var(--space-3) !important;
    padding-left: var(--space-3) !important;
    border-left: var(--border-width) solid var(--color-border);
  }
  .link.child {
    padding-left: var(--space-2);
  }
  .results li {
    margin-bottom: var(--space-1);
  }
  .hit {
    display: flex;
    flex-direction: column;
    gap: var(--space-0);
    padding: var(--space-2);
    color: var(--color-text);
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  .hit:hover {
    background: var(--color-bg-subtle);
  }
  .hit-title {
    font-weight: var(--font-weight-medium);
  }
  .hit-where,
  .hit-snippet {
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .hit-where {
    color: var(--color-accent);
  }
  .none {
    padding: var(--space-2);
    color: var(--color-text-muted);
  }

  .main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--size-titlebar) var(--space-6) var(--space-3);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .crumbs {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .crumbs a {
    color: inherit;
    text-decoration: none;
  }
  .crumbs a:hover {
    color: var(--color-text);
  }
  .crumbs .here {
    color: var(--color-text);
    font-weight: var(--font-weight-medium);
  }
  .sep {
    color: var(--color-text-faint);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .icon-button {
    display: grid;
    place-items: center;
    width: var(--size-control-sm);
    height: var(--size-control-sm);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .icon-button:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .icon-button :global(svg) {
    width: var(--size-icon);
    height: var(--size-icon);
  }
  .scroller {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  /* The page: the column in the middle, the outline beside it. */
  .page {
    display: grid;
    grid-template-columns: minmax(0, var(--size-docs-column)) var(--size-docs-toc);
    justify-content: center;
    gap: var(--space-12);
    padding: var(--space-10) var(--space-6) var(--space-12);
  }
  .doc h1,
  .landing h1 {
    margin: var(--space-0) var(--space-0) var(--space-2);
    font-size: var(--font-size-display);
    font-weight: var(--font-weight-medium);
    line-height: var(--line-height-tight);
  }
  .intro {
    margin: var(--space-0) var(--space-0) var(--space-8);
    font-size: var(--font-size-md);
    color: var(--color-text-muted);
  }
  .doc :global(.markdown) {
    font-size: var(--font-size-md);
    line-height: var(--line-height-relaxed);
  }
  .doc :global(.markdown h2) {
    margin-top: var(--space-10);
    font-size: var(--font-size-2xl);
    font-weight: var(--font-weight-medium);
  }
  .doc :global(.markdown h3) {
    margin-top: var(--space-6);
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-medium);
  }
  .doc :global(.markdown h2),
  .doc :global(.markdown h3) {
    scroll-margin-top: var(--space-6);
  }
  .doc :global(.markdown li) {
    margin-bottom: var(--space-1);
  }
  .doc :global(.markdown th) {
    text-align: left;
    background: var(--color-bg-subtle);
  }
  /* A block quote that starts with [!note], [!tip] or [!warning]. */
  .doc :global(.markdown blockquote.callout) {
    padding: var(--space-3) var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-bg-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .doc :global(.markdown blockquote.callout-tip) {
    background: var(--color-success-subtle);
  }
  .doc :global(.markdown blockquote.callout-warning) {
    background: var(--color-warning-subtle);
  }
  .toc {
    position: sticky;
    top: var(--space-0);
    align-self: start;
    font-size: var(--font-size-xs);
  }
  .toc ul {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
    border-left: var(--border-width) solid var(--color-border);
  }
  .toc-link {
    display: block;
    margin-left: calc(-1 * var(--border-width-strong));
    padding: var(--space-1) var(--space-3);
    color: var(--color-text-muted);
    text-decoration: none;
    border-left: var(--border-width-strong) solid transparent;
  }
  .toc-link.sub {
    padding-left: var(--space-6);
  }
  .toc-link:hover,
  .toc-link.active {
    color: var(--color-text);
  }
  .toc-link.active {
    border-left-color: var(--color-text);
  }

  /* The landing page: cards with a tinted top and the words under it, like Linear's. */
  .landing {
    max-width: calc(var(--size-docs-column) + var(--size-docs-toc));
    margin: var(--space-0) auto;
    padding: var(--space-10) var(--space-6) var(--space-12);
  }
  .landing h2 {
    margin: var(--space-8) var(--space-0) var(--space-4);
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-medium);
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--size-docs-card-min), 1fr));
    gap: var(--space-4);
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .card {
    display: flex;
    flex-direction: column;
    height: 100%;
    color: inherit;
    text-decoration: none;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    overflow: hidden;
  }
  .card:hover {
    border-color: var(--color-border-strong);
    box-shadow: var(--shadow-sm);
  }
  .card-art {
    display: flex;
    align-items: flex-start;
    height: var(--size-docs-card-icon);
    padding: var(--space-4);
    color: var(--color-text);
    background: var(--color-bg);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .card-text {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3) var(--space-4) var(--space-4);
  }
  .card-title {
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
  }
  .card-summary {
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
</style>
