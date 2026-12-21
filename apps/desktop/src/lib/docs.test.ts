// @vitest-environment jsdom
import { ICONS } from "./icons";
import { describe, expect, it } from "vitest";
import {
  brokenLinks,
  buildIndex,
  crumbs,
  decorateDoc,
  docHref,
  headingsOf,
  parseDoc,
  resolveLinks,
  searchDocs,
  slugify,
  splitFrontmatter,
} from "./docs";
import { docs } from "./docsBundle";
import { renderMarkdown } from "./markdown";

const file = (meta: Record<string, string>, body = "Text.") =>
  `---\n${Object.entries(meta)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n")}\n---\n\n${body}\n`;

describe("frontmatter", () => {
  it("splits flat key: value lines from the body", () => {
    const { meta, body } = splitFrontmatter('---\ntitle: "A: b"\norder: 3\n---\n\nHello\n');
    expect(meta).toEqual({ title: "A: b", order: "3" });
    expect(body).toBe("Hello\n");
  });

  it("treats a file with no frontmatter as all body", () => {
    expect(splitFrontmatter("Just text\r\nmore")).toEqual({
      meta: {},
      body: "Just text\nmore",
    });
  });
});

describe("headings", () => {
  it("lists ## and ### headings with unique anchors and plain words", () => {
    const body = "## One\n\ntext\n\n### `Two` and [link](x.md)\n\n## One\n\n#### skipped\n";
    expect(headingsOf(body)).toEqual([
      { id: "one", text: "One", level: 2 },
      { id: "two-and-link", text: "Two and link", level: 3 },
      { id: "one-2", text: "One", level: 2 },
    ]);
  });

  it("ignores headings inside code fences", () => {
    const body = "## Real\n\n```bash\n## not a heading\n```\n\n~~~\n## nor this\n~~~\n\n## After\n";
    expect(headingsOf(body).map((h) => h.text)).toEqual(["Real", "After"]);
  });

  it("slugifies words", () => {
    expect(slugify("Hard limits!")).toBe("hard-limits");
    expect(slugify("???")).toBe("section");
  });
});

describe("pages and the index", () => {
  it("reads a page's fields, with defaults", () => {
    const page = parseDoc("../docs/a.md", file({ title: "A", order: "x" }, "## H\n"))!;
    expect(page).toMatchObject({
      slug: "a",
      title: "A",
      section: "More",
      order: 1000,
      icon: "file",
      summary: "",
      featured: false,
    });
    expect(page.headings).toHaveLength(1);
  });

  it("skips a file with no title", () => {
    expect(parseDoc("../docs/x.md", "no frontmatter")).toBeNull();
  });

  it("groups pages by section in order, and nests a page under its parent", () => {
    const index = buildIndex({
      "../docs/c.md": file({ title: "C", section: "Two", order: "30" }),
      "../docs/a.md": file({ title: "A", section: "One", order: "10" }),
      "../docs/b.md": file({ title: "B", section: "One", order: "20" }),
      "../docs/a2.md": file({ title: "A2", section: "One", order: "11", parent: "a" }),
      // A parent in another section, or one that doesn't exist, leaves the page at the top.
      "../docs/d.md": file({ title: "D", section: "Two", order: "40", parent: "a" }),
      "../docs/e.md": file({ title: "E", section: "Two", order: "50", parent: "nope" }),
    });
    expect(index.sections.map((s) => s.title)).toEqual(["One", "Two"]);
    expect(
      index.sections.map((s) =>
        s.nodes.map((n) => [n.page.slug, ...n.children.map((c) => c.slug)].join(">")),
      ),
    ).toEqual([
      ["a>a2", "b"],
      ["c", "d", "e"],
    ]);
  });

  it("builds a breadcrumb with the parent for a nested page", () => {
    const index = buildIndex({
      "../docs/a.md": file({ title: "A", section: "One" }),
      "../docs/a2.md": file({ title: "A2", section: "One", parent: "a" }),
    });
    expect(crumbs(index, index.bySlug.get("a")!)).toEqual([{ label: "One" }, { label: "A" }]);
    expect(crumbs(index, index.bySlug.get("a2")!)).toEqual([
      { label: "One" },
      { label: "A", slug: "a" },
      { label: "A2" },
    ]);
  });
});

describe("links between pages", () => {
  const index = buildIndex({
    "../docs/a.md": file({ title: "A" }, "## Part\n\ntext\n"),
    "../docs/b.md": file(
      { title: "B" },
      "See [a](a.md), [part](a.md#part), [x](nope.md), [web](https://x.dev/a.md).",
    ),
  });

  it("turns file links into the app's addresses and leaves others alone", () => {
    expect(resolveLinks(index.bySlug.get("b")!.body, index).trim()).toBe(
      "See [a](#/docs/a), [part](#/docs/a/part), [x](nope.md), [web](https://x.dev/a.md).",
    );
  });

  it("names links to a missing page", () => {
    expect(brokenLinks(index)).toEqual([{ slug: "b", link: "nope.md" }]);
  });

  it("makes addresses", () => {
    expect(docHref()).toBe("#/docs");
    expect(docHref("a", "part")).toBe("#/docs/a/part");
  });

  it("survives sanitizing: a docs link stays an in-app link", () => {
    const html = renderMarkdown("[a](#/docs/a/part)");
    expect(html).toContain('href="#/docs/a/part"');
    expect(html).toContain("data-app-route");
  });
});

describe("search", () => {
  const index = buildIndex({
    "../docs/perm.md": file(
      { title: "Permissions", summary: "What asks first.", order: "1" },
      "## Hard limits\n\nNothing turns these off, not even Bypass.\n\n## Modes\n\nManual asks.\n",
    ),
    "../docs/mem.md": file(
      { title: "Memory", summary: "Notes it keeps.", order: "2" },
      "The assistant keeps notes. A hard problem is forgetting.\n",
    ),
    "../docs/other.md": file({ title: "Other", order: "3" }, "Nothing relevant."),
  });

  it("returns nothing for an empty query", () => {
    expect(searchDocs(index, "  ")).toEqual([]);
  });

  it("ranks a title match above a body match", () => {
    expect(searchDocs(index, "memory").map((h) => h.page.slug)).toEqual(["mem"]);
    const hits = searchDocs(index, "notes");
    expect(hits.map((h) => h.page.slug)).toEqual(["mem"]);
  });

  it("needs every word, and names the heading the words are under", () => {
    const hits = searchDocs(index, "hard bypass");
    expect(hits).toHaveLength(1);
    expect(hits[0]!.page.slug).toBe("perm");
    expect(hits[0]!.heading?.id).toBe("hard-limits");
    expect(hits[0]!.snippet).toContain("Bypass");
    expect(searchDocs(index, "hard zebra")).toEqual([]);
  });

  it("puts a heading match above a plain text match", () => {
    const slugs = searchDocs(index, "hard").map((h) => h.page.slug);
    expect(slugs).toEqual(["perm", "mem"]);
  });

  it("respects the limit", () => {
    expect(searchDocs(index, "e", 2).length).toBeLessThanOrEqual(2);
  });
});

describe("decorating rendered pages", () => {
  it("gives headings their anchors and makes callouts", () => {
    const body = "## Alpha\n\n> [!warning] Careful here.\n\n> A plain quote.\n\n### Beta\n";
    const root = document.createElement("div");
    root.innerHTML = renderMarkdown(body);
    decorateDoc(root, headingsOf(body));
    expect(root.querySelector("h2")?.id).toBe("alpha");
    expect(root.querySelector("h3")?.id).toBe("beta");
    const quotes = root.querySelectorAll("blockquote");
    expect(quotes[0]!.classList.contains("callout-warning")).toBe(true);
    expect(quotes[0]!.textContent?.trim()).toBe("Careful here.");
    expect(quotes[1]!.classList.contains("callout")).toBe(false);
  });
});

describe("the pages built into the app", () => {
  it("has the sections the docs promise", () => {
    expect(docs.sections.map((s) => s.title)).toEqual([
      "Getting started",
      "Using Interfacer",
      "Design",
      "Developers",
    ]);
  });

  it("gives every page a summary, a known icon and a unique slug", () => {
    const icons = Object.keys(ICONS);
    for (const p of docs.pages) {
      expect(p.summary, p.slug).not.toBe("");
      expect(icons, `${p.slug} icon`).toContain(p.icon);
      expect(p.body, `${p.slug} has its own # title`).not.toMatch(/^# /m);
    }
    expect(new Set(docs.pages.map((p) => p.slug)).size).toBe(docs.pages.length);
  });

  it("has no link to a page or heading that doesn't exist", () => {
    expect(brokenLinks(docs)).toEqual([]);
  });

  it("nests only under a page of the same section", () => {
    for (const p of docs.pages)
      if (p.parent) expect(docs.bySlug.get(p.parent)?.section, p.slug).toBe(p.section);
  });
});
