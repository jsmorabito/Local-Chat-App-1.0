// The built-in documentation: plain Markdown files with a little frontmatter, turned into an
// index (sections, nested pages), outlines and a search. This file is pure: the files come in as
// a map of path to text, so tests can pass their own. `docsBundle.ts` passes the real ones.
import { href } from "./router";

export interface DocHeading {
  /** The anchor: a slug of the heading's words, made unique within the page. */
  id: string;
  text: string;
  level: 2 | 3;
}

export interface DocPage {
  /** From the file name (`permissions.md` is `permissions`); it is the page's address. */
  slug: string;
  title: string;
  /** The group of the sidebar the page is listed under. */
  section: string;
  /** Sorts the pages of a section, and the sections themselves (by their first page). */
  order: number;
  /** A Lucide name from `lib/icons.ts`. */
  icon: string;
  /** One line under the title, and on the page's card. */
  summary: string;
  /** The slug of the page this one is nested under, if any. */
  parent?: string;
  /** Shown under "Popular" on the landing page. */
  featured: boolean;
  /** The Markdown after the frontmatter. */
  body: string;
  headings: DocHeading[];
}

export interface DocNode {
  page: DocPage;
  children: DocPage[];
}

export interface DocSection {
  title: string;
  nodes: DocNode[];
}

export interface DocsIndex {
  pages: DocPage[];
  sections: DocSection[];
  bySlug: Map<string, DocPage>;
}

export interface DocHit {
  page: DocPage;
  /** The heading the match is under, when it is not the top of the page. */
  heading?: DocHeading;
  snippet: string;
  score: number;
}

/** Splits `---` frontmatter (flat `key: value` lines) from the text after it. */
export function splitFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const text = raw.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of match[1]!.split("\n")) {
    const at = line.indexOf(":");
    if (at <= 0) continue;
    const value = line
      .slice(at + 1)
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2");
    meta[line.slice(0, at).trim()] = value;
  }
  return { meta, body: text.slice(match[0].length).replace(/^\n+/, "") };
}

/** Words to an anchor: lower case, letters and digits, with dashes between. */
export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "section"
  );
}

/** A heading's words without the Markdown around them (code ticks, links, emphasis). */
function plainText(markdown: string): string {
  return markdown
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_]+/g, "")
    .trim();
}

/** The `##` and `###` headings of a page, in order, skipping any inside a code fence. */
export function headingsOf(body: string): DocHeading[] {
  const out: DocHeading[] = [];
  const used = new Map<string, number>();
  let fence = "";
  for (const line of body.split("\n")) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (fence === mark) fence = "";
      continue;
    }
    if (fence) continue;
    const m = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const text = plainText(m[2]!);
    const base = slugify(text);
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    out.push({ id: n ? `${base}-${n + 1}` : base, text, level: m[1]!.length === 2 ? 2 : 3 });
  }
  return out;
}

/** One file to a page, or null when it has no title (a stray file is skipped, not shown). */
export function parseDoc(path: string, raw: string): DocPage | null {
  const slug = path.replace(/^.*\//, "").replace(/\.md$/i, "");
  const { meta, body } = splitFrontmatter(raw);
  const title = meta.title?.trim();
  if (!slug || !title) return null;
  const order = Number(meta.order);
  return {
    slug,
    title,
    section: meta.section?.trim() || "More",
    order: Number.isFinite(order) ? order : 1000,
    icon: meta.icon?.trim() || "file",
    summary: meta.summary?.trim() ?? "",
    parent: meta.parent?.trim() || undefined,
    featured: meta.featured?.trim() === "true",
    body,
    headings: headingsOf(body),
  };
}

/** Builds the index. A page whose `parent` isn't a page of the same section sits at the top. */
export function buildIndex(files: Record<string, string>): DocsIndex {
  const pages = Object.entries(files)
    .map(([path, raw]) => parseDoc(path, raw))
    .filter((p): p is DocPage => p !== null)
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  const nested = (p: DocPage) => {
    const parent = p.parent ? bySlug.get(p.parent) : undefined;
    return parent && !parent.parent && parent.section === p.section ? parent : undefined;
  };
  const sections: DocSection[] = [];
  for (const page of pages) {
    if (nested(page)) continue;
    let section = sections.find((s) => s.title === page.section);
    if (!section) sections.push((section = { title: page.section, nodes: [] }));
    section.nodes.push({ page, children: pages.filter((c) => nested(c) === page) });
  }
  return { pages, sections, bySlug };
}

/** The address of a page, or of a heading in it. */
export function docHref(slug?: string, heading?: string): string {
  return href({ name: "docs", page: slug, heading });
}

/** The page and its section, as the breadcrumb shows them (a nested page shows its parent too). */
export function crumbs(index: DocsIndex, page: DocPage): { label: string; slug?: string }[] {
  const out: { label: string; slug?: string }[] = [{ label: page.section }];
  const parent = page.parent ? index.bySlug.get(page.parent) : undefined;
  if (parent && parent.section === page.section)
    out.push({ label: parent.title, slug: parent.slug });
  out.push({ label: page.title });
  return out;
}

/**
 * Links to another page, written as a file (`permissions.md`, `permissions.md#hard-limits`) so
 * they work on GitHub too, become the app's own addresses.
 */
export function resolveLinks(body: string, index: DocsIndex): string {
  return body.replace(
    /\]\(([A-Za-z0-9_-]+)\.md(?:#([A-Za-z0-9_-]+))?\)/g,
    (whole, slug: string, heading?: string) =>
      index.bySlug.has(slug) ? `](${docHref(slug, heading)})` : whole,
  );
}

/** Slugs that links in the pages name but no page has. Used by tests. */
export function brokenLinks(index: DocsIndex): { slug: string; link: string }[] {
  const out: { slug: string; link: string }[] = [];
  for (const page of index.pages) {
    for (const m of page.body.matchAll(/\]\(([A-Za-z0-9_-]+)\.md(?:#([A-Za-z0-9_-]+))?\)/g)) {
      const target = index.bySlug.get(m[1]!);
      if (!target || (m[2] && !target.headings.some((h) => h.id === m[2])))
        out.push({ slug: page.slug, link: m[0].slice(2, -1) });
    }
  }
  return out;
}

const SNIPPET = 90;

/** A short stretch of `text` around the first match, with ellipses where it was cut. */
function snippetAround(text: string, at: number): string {
  const flat = text.replace(/\s+/g, " ");
  const start = Math.max(0, at - SNIPPET / 3);
  const cut = flat.slice(start, start + SNIPPET).trim();
  return `${start > 0 ? "…" : ""}${cut}${start + SNIPPET < flat.length ? "…" : ""}`;
}

/** Strips code fences' markers, heading hashes and link syntax so the body reads as words. */
function readable(body: string): string {
  return body
    .replace(/^\s*(```|~~~).*$/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>|]/g, "");
}

/**
 * Pages that match every word of the query, best first: a title match beats a heading match,
 * which beats the text. Each hit names the heading it was found under.
 */
export function searchDocs(index: DocsIndex, query: string, limit = 8): DocHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hits: DocHit[] = [];
  for (const page of index.pages) {
    const title = page.title.toLowerCase();
    const summary = page.summary.toLowerCase();
    const text = readable(page.body);
    const lower = text.toLowerCase();
    const heads = page.headings.map((h) => ({ h, lower: h.text.toLowerCase() }));
    if (!words.every((w) => title.includes(w) || summary.includes(w) || lower.includes(w)))
      continue;
    let score = 0;
    for (const w of words) {
      if (title.includes(w)) score += title.startsWith(w) ? 12 : 10;
      if (summary.includes(w)) score += 3;
      if (heads.some((x) => x.lower.includes(w))) score += 5;
      if (lower.includes(w)) score += 1;
    }
    // The first heading that holds a word, else the first place in the text that does.
    const head = heads.find((x) => words.some((w) => x.lower.includes(w)))?.h;
    const first = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0);
    const snippet =
      first.length > 0 ? snippetAround(text, Math.min(...first)) : page.summary || page.title;
    hits.push({ page, heading: head, snippet, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.page.order - b.page.order).slice(0, limit);
}

/** Callout kinds written as `> [!note]`, the way Obsidian does. */
const CALLOUT = /^\s*\[!(note|tip|warning)\]\s*/i;

/**
 * Touches up rendered Markdown: gives the `##` and `###` headings their anchors, and turns a
 * block quote that starts with `[!note]`, `[!tip]` or `[!warning]` into a callout.
 */
export function decorateDoc(root: HTMLElement, headings: DocHeading[]): void {
  const found = root.querySelectorAll<HTMLElement>("h2, h3");
  found.forEach((el, i) => {
    const h = headings[i];
    if (h) el.id = h.id;
  });
  for (const quote of root.querySelectorAll<HTMLElement>("blockquote")) {
    const first = quote.firstElementChild;
    const kind = first ? CALLOUT.exec(first.textContent ?? "")?.[1]?.toLowerCase() : undefined;
    if (!first || !kind) continue;
    // The marker is the first words of the first paragraph's first text.
    const text = first.firstChild;
    if (text?.nodeType === Node.TEXT_NODE)
      text.textContent = (text.textContent ?? "").replace(CALLOUT, "");
    quote.classList.add("callout", `callout-${kind}`);
  }
}
