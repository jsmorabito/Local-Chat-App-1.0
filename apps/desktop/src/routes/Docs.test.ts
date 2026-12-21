// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildIndex } from "../lib/docs";
import DocsPage from "./Docs.svelte";

const page = (meta: string, body: string) => `---\n${meta}\n---\n\n${body}\n`;
const index = buildIndex({
  "../docs/start.md": page(
    "title: Start\nsection: Basics\norder: 1\nicon: rocket\nsummary: Begin here.\nfeatured: true",
    "## Setup\n\nDo [the next thing](next.md#details).\n\n### Sub step\n\n> [!tip] A tip.\n",
  ),
  "../docs/next.md": page(
    "title: Next\nsection: Basics\norder: 2\nsummary: The second page.",
    "## Details\n\nMore.\n",
  ),
  "../docs/child.md": page(
    "title: Child\nsection: Basics\norder: 3\nparent: next\nsummary: Nested.",
    "Body text about zebras.\n",
  ),
});

describe("docs page", () => {
  beforeEach(() => (window.location.hash = ""));
  afterEach(() => cleanup());

  it("shows the landing page with cards", () => {
    render(DocsPage, { index });
    expect(screen.getByRole("heading", { level: 1, name: "Interfacer Docs" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Popular" })).toBeTruthy();
    const cards = screen
      .getAllByRole("link")
      .filter((l) => l.classList.contains("card"))
      .map((l) => l.getAttribute("href"));
    // Start is under Popular and under none other; Next is under Explore; Child is nested.
    expect(cards).toEqual(["#/docs/start", "#/docs/next"]);
  });

  it("shows a page with its breadcrumb, intro, outline and the current link marked", async () => {
    render(DocsPage, { index, page: "start" });
    expect(screen.getByRole("heading", { level: 1, name: "Start" })).toBeTruthy();
    expect(screen.getByText("Begin here.")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Documentation" });
    expect(within(nav).getByRole("link", { name: "Start" }).getAttribute("aria-current")).toBe(
      "page",
    );
    const toc = screen.getByRole("navigation", { name: "On this page" });
    expect(
      within(toc)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["Setup", "Sub step"]);
    // The rendered headings carry the anchors the outline points at, and the tip is a callout.
    expect((await screen.findByRole("heading", { name: "Setup" })).id).toBe("setup");
    expect(document.querySelector("blockquote.callout-tip")).toBeTruthy();
    // A file link between pages is an in-app link.
    const link = screen.getByRole("link", { name: "the next thing" });
    expect(link.getAttribute("href")).toBe("#/docs/next/details");
  });

  it("nests a child under its parent only while the parent is open", () => {
    const { unmount } = render(DocsPage, { index, page: "start" });
    expect(screen.queryByRole("link", { name: "Child" })).toBeNull();
    unmount();
    render(DocsPage, { index, page: "next" });
    expect(screen.getByRole("link", { name: "Child" })).toBeTruthy();
  });

  it("shows the parent in a nested page's breadcrumb", () => {
    render(DocsPage, { index, page: "child" });
    const crumbs = document.querySelector(".crumbs")!;
    expect(crumbs.textContent?.replace(/\s+/g, " ").trim()).toBe("Basics/ Next/ Child");
    expect(within(crumbs as HTMLElement).getByRole("link", { name: "Next" })).toBeTruthy();
  });

  it("searches, links to the matching heading, and says when nothing matches", async () => {
    const user = userEvent.setup();
    render(DocsPage, { index });
    const box = screen.getByRole("searchbox", { name: "Search the docs" });
    await user.type(box, "zebras");
    const results = screen.getByRole("list", { name: "Search results" });
    expect(within(results).getByRole("link", { name: /Child/ }).getAttribute("href")).toBe(
      "#/docs/child",
    );
    await user.clear(box);
    await user.type(box, "details");
    expect(
      within(screen.getByRole("list", { name: "Search results" }))
        .getByRole("link", { name: /Next/ })
        .getAttribute("href"),
    ).toBe("#/docs/next/details");
    await user.clear(box);
    await user.type(box, "qqqq");
    expect(screen.getByText(/Nothing found/)).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("list", { name: "Search results" })).toBeNull();
  });

  it("says so for a page that doesn't exist", () => {
    render(DocsPage, { index, page: "nope" });
    expect(screen.getByRole("heading", { level: 1, name: /No page called/ })).toBeTruthy();
  });

  it("has Open app go back to the chat", () => {
    render(DocsPage, { index });
    expect(screen.getByRole("link", { name: "Open app" }).getAttribute("href")).toBe("#/");
  });
});
